import { Injectable } from '@nestjs/common';
import { LIVE_LIMITS, LIVE_REACTIONS } from '@faith/config';
import type { Prisma } from '@faith/database';
import { badRequest, conflict, forbidden, notFound, tooMany } from '../core/errors';
import { MediaService, rooms } from '../core/media.service';
import { PrismaService } from '../core/prisma.service';
import { RealtimeHub } from '../realtime/hub';
import { SafetyService } from '../safety/safety.service';
import { LiveAccess } from './access';

const author = { select: { id: true, profile: { select: { displayName: true, username: true } } } } as const;
const messageInclude = {
  author,
  replyTo: { select: { id: true, body: true, status: true, author } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ChannelMessageInclude;

type Row = Prisma.ChannelMessageGetPayload<{ include: typeof messageInclude }>;
type Who = { id: string; profile: { displayName: string; username: string } | null };

const person = (u: Who) => ({ id: u.id, name: u.profile?.displayName ?? 'FAITH', username: u.profile?.username ?? null });

/** Letters, digits, punctuation, emoji, new lines and tabs; no other control characters. */
// eslint-disable-next-line no-control-regex -- removing control characters is the point
export const cleanText = (body: string) => body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

/** Reactions grouped by emoji, with who reacted (the first 50) so each viewer can tell their own. */
function summarize(rows: { emoji: string; userId: string }[]) {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.emoji, [...(by.get(r.emoji) ?? []), r.userId]);
  return [...by].map(([emoji, users]) => ({ emoji, count: users.length, users: users.slice(0, 50) }));
}

export function messageView(m: Row) {
  return {
    id: m.id, channelId: m.channelId, body: m.body, createdAt: m.createdAt, editedAt: m.editedAt,
    author: person(m.author),
    replyTo: m.replyTo
      ? { id: m.replyTo.id, body: m.replyTo.status === 'VISIBLE' ? m.replyTo.body.slice(0, 160) : '', deleted: m.replyTo.status !== 'VISIBLE', author: person(m.replyTo.author) }
      : null,
    reactions: summarize(m.reactions),
  };
}

/** Default channel names in the owner's language: one chat, one voice room. */
export const DEFAULT_CHANNELS: Record<string, [string, string]> = {
  uz: ['umumiy', 'Ovozli xona'], ru: ['общий', 'Голосовой'], en: ['general', 'Voice'], tr: ['genel', 'Sesli sohbet'],
  kk: ['жалпы', 'Дауыс'], ar: ['عام', 'صوتي'], zh: ['综合', '语音'], es: ['general', 'Voz'],
};

/**
 * Community chat channels and voice rooms, the way a Discord server works: messages are saved
 * here and pushed to everyone who has the channel open; voice rooms are media rooms anyone in the
 * community can drop into.
 */
@Injectable()
export class ChatService {
  /** Recent send times per person and channel, for the slow-down rule. */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LiveAccess,
    private readonly hub: RealtimeHub,
    private readonly media: MediaService,
    private readonly safety: SafetyService,
  ) {}

  /** Everything a space page needs at first paint. */
  async space(slug: string, userId: string) {
    const c = await this.prisma.db.community.findUnique({
      where: { slug },
      select: {
        id: true, slug: true, name: true, description: true, visibility: true, ownerId: true,
        product: { select: { slug: true } },
        _count: { select: { members: { where: { status: 'ACTIVE' } } } },
        channels: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, kind: true, topic: true, position: true } },
      },
    });
    if (!c) throw notFound('COMMUNITY_NOT_FOUND');
    const a = await this.access.community(c.id, userId);
    if (a?.banned) throw forbidden('BANNED_FROM_COMMUNITY');
    const canRead = !!a?.canRead;
    const chatIds = c.channels.filter((ch) => ch.kind === 'CHAT').map((ch) => ch.id);
    const [latest, reads, streams, meetings] = canRead
      ? await Promise.all([
          this.prisma.db.channelMessage.groupBy({
            by: ['channelId'], where: { channelId: { in: chatIds }, status: 'VISIBLE', authorId: { not: userId } }, _max: { createdAt: true },
          }),
          this.prisma.db.channelRead.findMany({ where: { userId, channelId: { in: chatIds } } }),
          this.prisma.db.liveStream.findMany({
            where: { communityId: c.id, status: { in: ['LIVE', 'SCHEDULED'] } },
            // Live first, then the soonest scheduled.
            orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { scheduledAt: 'asc' }], take: 10,
            select: { id: true, title: true, status: true, startedAt: true, scheduledAt: true, host: author },
          }),
          this.prisma.db.meeting.findMany({
            where: { communityId: c.id, endedAt: null, OR: [{ scheduledAt: null }, { scheduledAt: { gte: new Date(Date.now() - 6 * 3_600_000) } }] },
            orderBy: { createdAt: 'desc' }, take: 10,
            select: { code: true, title: true, scheduledAt: true, startedAt: true, host: author },
          }),
        ])
      : [[], [], [], []];
    const readAt = new Map(reads.map((r) => [r.channelId, r.lastReadAt]));
    const newest = new Map(latest.map((l) => [l.channelId, l._max.createdAt]));
    const { _count, channels, ...community } = c;
    return {
      community: { ...community, memberCount: _count.members },
      me: { id: userId, member: !!a?.member, moderator: !!a?.moderator, canRead },
      media: this.media.enabled,
      channels: canRead
        ? channels.map((ch) => {
            const last = newest.get(ch.id);
            const read = readAt.get(ch.id);
            return { ...ch, unread: ch.kind === 'CHAT' && !!last && (!read || last > read) };
          })
        : [],
      streams: streams.map((s) => ({ ...s, host: person(s.host) })),
      meetings: meetings.map((m) => ({ ...m, host: person(m.host) })),
    };
  }

  // --- Channels -------------------------------------------------------------

  async createChannel(communityId: string, userId: string, body: { name: string; kind?: 'CHAT' | 'VOICE'; topic?: string }) {
    await this.access.moderating(communityId, userId);
    const count = await this.prisma.db.communityChannel.count({ where: { communityId } });
    if (count >= LIVE_LIMITS.channelsPerCommunity) throw conflict('CHANNEL_LIMIT_REACHED');
    const ch = await this.prisma.db.communityChannel.create({
      data: { communityId, name: body.name, kind: body.kind ?? 'CHAT', topic: body.topic || null, position: count },
      select: { id: true, name: true, kind: true, topic: true, position: true },
    });
    this.hub.publish(`community:${communityId}`, 'channel.created', { ...ch, unread: false });
    return ch;
  }

  async updateChannel(channelId: string, userId: string, body: { name?: string; topic?: string | null }) {
    const ch = await this.access.channel(channelId);
    await this.access.moderating(ch.communityId, userId);
    const updated = await this.prisma.db.communityChannel.update({
      where: { id: channelId },
      data: { name: body.name ?? undefined, topic: body.topic === undefined ? undefined : body.topic || null },
      select: { id: true, name: true, kind: true, topic: true, position: true },
    });
    this.hub.publish(`community:${ch.communityId}`, 'channel.updated', updated);
    return updated;
  }

  async deleteChannel(channelId: string, userId: string) {
    const ch = await this.access.channel(channelId);
    await this.access.moderating(ch.communityId, userId);
    if (ch.kind === 'CHAT') {
      const chats = await this.prisma.db.communityChannel.count({ where: { communityId: ch.communityId, kind: 'CHAT' } });
      if (chats <= 1) throw conflict('LAST_CHAT_CHANNEL');
    } else {
      await this.media.closeRoom(rooms.voice(ch.id));
    }
    await this.prisma.db.communityChannel.delete({ where: { id: channelId } });
    this.hub.publish(`community:${ch.communityId}`, 'channel.deleted', { id: channelId });
    return { status: 'ok' };
  }

  // --- Messages -------------------------------------------------------------

  private async chatChannel(channelId: string) {
    const ch = await this.access.channel(channelId);
    if (ch.kind !== 'CHAT') throw badRequest('NOT_A_CHAT_CHANNEL');
    return ch;
  }

  /** A page of history, oldest first; `before` walks back from a message id. */
  async history(channelId: string, userId: string, before?: string, limit = 50) {
    const ch = await this.chatChannel(channelId);
    await this.access.readable(ch.communityId, userId);
    const take = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.db.channelMessage.findMany({
      where: { channelId, status: 'VISIBLE', authorId: { notIn: await this.safety.hiddenFrom(userId) } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      include: messageInclude,
    });
    const more = rows.length > take;
    return { messages: rows.slice(0, take).reverse().map(messageView), more };
  }

  /** At most five messages in five seconds per person and channel: chat stays readable. */
  private slowDown(userId: string, channelId: string) {
    const key = `${userId}:${channelId}`;
    const now = Date.now();
    const times = (this.recent.get(key) ?? []).filter((t) => now - t < 5_000);
    if (times.length >= 5) throw tooMany('SLOW_DOWN');
    times.push(now);
    this.recent.set(key, times);
    if (this.recent.size > 20_000) for (const [k, v] of this.recent) if (v.every((t) => now - t >= 5_000)) this.recent.delete(k);
  }

  async send(channelId: string, userId: string, body: { body: string; replyToId?: string }) {
    const ch = await this.chatChannel(channelId);
    await this.access.writable(ch.communityId, userId);
    const text = cleanText(body.body);
    if (!text) throw badRequest('VALIDATION');
    this.slowDown(userId, channelId);
    if (body.replyToId) {
      const parent = await this.prisma.db.channelMessage.findUnique({ where: { id: body.replyToId }, select: { channelId: true } });
      if (parent?.channelId !== channelId) throw notFound('MESSAGE_NOT_FOUND');
    }
    const m = await this.prisma.db.channelMessage.create({
      data: { channelId, authorId: userId, body: text, replyToId: body.replyToId ?? null },
      include: messageInclude,
    });
    const view = messageView(m);
    this.hub.publish(`channel:${channelId}`, 'message.new', view);
    this.hub.publish(`community:${ch.communityId}`, 'channel.activity', { channelId, authorId: userId });
    return view;
  }

  async edit(messageId: string, userId: string, body: string) {
    const m = await this.prisma.db.channelMessage.findUnique({ where: { id: messageId }, include: { channel: true } });
    if (!m || m.status !== 'VISIBLE') throw notFound('MESSAGE_NOT_FOUND');
    if (m.authorId !== userId) throw forbidden('NOT_YOUR_MESSAGE');
    await this.access.writable(m.channel.communityId, userId);
    const text = cleanText(body);
    if (!text) throw badRequest('VALIDATION');
    const updated = await this.prisma.db.channelMessage.update({ where: { id: messageId }, data: { body: text, editedAt: new Date() }, include: messageInclude });
    const view = messageView(updated);
    this.hub.publish(`channel:${m.channelId}`, 'message.edit', view);
    return view;
  }

  /** The author takes back their own message; moderators remove anyone's. */
  async remove(messageId: string, userId: string) {
    const m = await this.prisma.db.channelMessage.findUnique({ where: { id: messageId }, include: { channel: true } });
    if (!m || m.status !== 'VISIBLE') throw notFound('MESSAGE_NOT_FOUND');
    if (m.authorId !== userId) await this.access.moderating(m.channel.communityId, userId);
    else await this.access.readable(m.channel.communityId, userId);
    await this.prisma.db.channelMessage.update({ where: { id: messageId }, data: { status: 'REMOVED' } });
    this.hub.publish(`channel:${m.channelId}`, 'message.delete', { id: messageId });
    return { status: 'ok' };
  }

  /** Adds the reaction, or takes it away when the person already gave it. */
  async react(messageId: string, userId: string, emoji: string) {
    if (!LIVE_REACTIONS.includes(emoji as never)) throw badRequest('VALIDATION');
    const m = await this.prisma.db.channelMessage.findUnique({ where: { id: messageId }, include: { channel: true } });
    if (!m || m.status !== 'VISIBLE') throw notFound('MESSAGE_NOT_FOUND');
    await this.access.writable(m.channel.communityId, userId);
    const key = { messageId_userId_emoji: { messageId, userId, emoji } };
    const existing = await this.prisma.db.channelReaction.findUnique({ where: key });
    if (existing) await this.prisma.db.channelReaction.delete({ where: key });
    else await this.prisma.db.channelReaction.create({ data: { messageId, userId, emoji } });
    const rows = await this.prisma.db.channelReaction.findMany({ where: { messageId }, orderBy: { createdAt: 'asc' }, select: { emoji: true, userId: true } });
    const reactions = summarize(rows);
    this.hub.publish(`channel:${m.channelId}`, 'message.reactions', { id: messageId, reactions });
    return { id: messageId, reactions };
  }

  async markRead(channelId: string, userId: string) {
    const ch = await this.chatChannel(channelId);
    await this.access.readable(ch.communityId, userId);
    const now = new Date();
    await this.prisma.db.channelRead.upsert({
      where: { channelId_userId: { channelId, userId } },
      update: { lastReadAt: now },
      create: { channelId, userId, lastReadAt: now },
    });
    return { status: 'ok' };
  }

  // --- Voice rooms ----------------------------------------------------------

  /** A pass into a voice room: members only, with camera, microphone and screen sharing. */
  async voiceToken(channelId: string, userId: string) {
    const ch = await this.access.channel(channelId);
    if (ch.kind !== 'VOICE') throw badRequest('NOT_A_VOICE_CHANNEL');
    const a = await this.access.writable(ch.communityId, userId);
    this.media.assert();
    const profile = await this.prisma.db.userProfile.findUnique({ where: { userId }, select: { displayName: true } });
    const token = await this.media.token({
      room: rooms.voice(ch.id), identity: userId, name: profile?.displayName ?? 'FAITH',
      publish: ['camera', 'microphone', 'screen'], data: true,
      metadata: { role: a.community.ownerId === userId ? 'owner' : a.moderator ? 'moderator' : 'member', userId },
      maxParticipants: LIVE_LIMITS.voice,
    });
    return { url: this.media.url, token, room: rooms.voice(ch.id) };
  }

  /** A moderator takes someone out of a voice room. */
  async voiceKick(channelId: string, userId: string, targetId: string) {
    const ch = await this.access.channel(channelId);
    if (ch.kind !== 'VOICE') throw badRequest('NOT_A_VOICE_CHANNEL');
    const a = await this.access.moderating(ch.communityId, userId);
    if (targetId === a.community.ownerId) throw forbidden('CANNOT_MODERATE_OWNER');
    await this.media.removeParticipant(rooms.voice(ch.id), targetId);
    return { status: 'ok' };
  }
}
