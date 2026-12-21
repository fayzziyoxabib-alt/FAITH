import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomToken, decrypt, encrypt } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound, tooMany } from '../core/errors';
import { logger } from '../core/logger';
import { MediaService, rooms } from '../core/media.service';
import { PrismaService } from '../core/prisma.service';
import { RealtimeHub } from '../realtime/hub';
import { SafetyService } from '../safety/safety.service';
import { LiveAccess } from './access';
import { cleanText } from './chat.service';
import { RecordingsService } from './recordings.service';

const person = { select: { id: true, profile: { select: { displayName: true, username: true } } } } as const;
type Who = { id: string; profile: { displayName: string; username: string } | null };
const named = (u: Who) => ({ id: u.id, name: u.profile?.displayName ?? 'FAITH', username: u.profile?.username ?? null });

/** A broadcast left running by a crashed browser ends on its own after this long. */
const MAX_LIVE_MS = 12 * 3_600_000;

/**
 * Live broadcasts: a host goes live from the browser (camera, screen, or OBS through RTMP), and
 * viewers watch with live chat and reactions. A broadcast in a private (VIP) community is for its
 * members only and carries each viewer's name over the picture.
 */
@Injectable()
export class StreamsService implements OnModuleInit, OnModuleDestroy {
  /** Viewers the host asked on stage, per broadcast. Kept in memory: a restart simply asks again. */
  private readonly stage = new Map<string, Set<string>>();
  private readonly recent = new Map<string, number[]>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LiveAccess,
    private readonly hub: RealtimeHub,
    private readonly media: MediaService,
    private readonly recordings: RecordingsService,
    private readonly safety: SafetyService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.endAbandoned(), 10 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async endAbandoned() {
    try {
      const stale = await this.prisma.db.liveStream.findMany({
        where: { status: 'LIVE', startedAt: { lt: new Date(Date.now() - MAX_LIVE_MS) } }, select: { id: true },
      });
      for (const s of stale) await this.finish(s.id);
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'ending abandoned broadcasts failed');
    }
  }

  private view(s: {
    id: string; title: string; description: string; status: string; scheduledAt: Date | null; startedAt: Date | null; endedAt: Date | null;
    host: Who; community: { slug: string; name: string; visibility: string; product?: { slug: string } | null } | null;
  }) {
    return {
      id: s.id, title: s.title, description: s.description, status: s.status, scheduledAt: s.scheduledAt, startedAt: s.startedAt, endedAt: s.endedAt,
      host: named(s.host),
      community: s.community ? { slug: s.community.slug, name: s.community.name, visibility: s.community.visibility, product: s.community.product ?? null } : null,
      viewers: s.status === 'LIVE' ? this.hub.count(`stream:${s.id}`) : 0,
    };
  }

  private readonly include = {
    host: person,
    community: { select: { slug: true, name: true, visibility: true, product: { select: { slug: true } } } },
  } as const;

  async create(userId: string, body: { title: string; description?: string; communityId?: string; scheduledAt?: Date; record?: boolean }) {
    if (body.communityId) await this.access.moderating(body.communityId, userId);
    const open = await this.prisma.db.liveStream.count({ where: { hostId: userId, status: { in: ['SCHEDULED', 'LIVE'] } } });
    if (open >= 20) throw conflict('TOO_MANY_OPEN_STREAMS');
    const s = await this.prisma.db.liveStream.create({
      data: {
        hostId: userId, title: cleanText(body.title).slice(0, 120), description: cleanText(body.description ?? '').slice(0, 2000),
        communityId: body.communityId ?? null, scheduledAt: body.scheduledAt ?? null, record: body.record ?? true,
      },
      include: this.include,
    });
    return this.view(s);
  }

  /** Broadcasts that are live now, then the next scheduled ones: for discovery pages. */
  async discover() {
    const rows = await this.prisma.db.liveStream.findMany({
      where: { OR: [{ status: 'LIVE' }, { status: 'SCHEDULED', scheduledAt: { gte: new Date(Date.now() - 3_600_000) } }] },
      orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { scheduledAt: 'asc' }],
      take: 24,
      include: this.include,
    });
    return rows.map((s) => this.view(s));
  }

  async mine(userId: string) {
    const rows = await this.prisma.db.liveStream.findMany({
      where: { hostId: userId }, orderBy: { createdAt: 'desc' }, take: 50, include: this.include,
    });
    return rows.map((s) => this.view(s));
  }

  /** The watch page: what it is and whether this person may watch. */
  async detail(id: string, userId?: string | null) {
    const w = await this.access.watch(id, userId);
    const s = await this.prisma.db.liveStream.findUniqueOrThrow({ where: { id }, include: this.include });
    return {
      ...this.view(s),
      access: { allowed: w.allowed, host: w.host, moderator: w.moderator, signedIn: !!userId },
      onStage: !!userId && !!this.stage.get(id)?.has(userId),
      media: this.media.enabled,
    };
  }

  private async hosting(id: string, userId: string) {
    const s = await this.prisma.db.liveStream.findUnique({ where: { id } });
    if (!s) throw notFound('STREAM_NOT_FOUND');
    if (s.hostId !== userId) throw forbidden('STREAM_HOST_REQUIRED');
    return s;
  }

  async start(id: string, userId: string) {
    const s = await this.hosting(id, userId);
    if (s.status === 'ENDED') throw conflict('STREAM_ENDED');
    this.media.assert();
    if (s.status === 'LIVE') return { status: 'LIVE' };
    const started = await this.prisma.db.liveStream.update({
      where: { id }, data: { status: 'LIVE', startedAt: new Date() }, include: this.include,
    });
    const view = this.view(started);
    if (s.record && this.media.canRecord) await this.recordings.tryStart({ kind: 'stream', id, title: s.title, hostId: userId });
    this.hub.publish(`stream:${id}`, 'stream.state', { status: 'LIVE' });
    if (s.communityId) {
      this.hub.publish(`community:${s.communityId}`, 'live.started', view);
      // Every member hears about it, in their own language.
      const members = await this.prisma.db.communityMember.findMany({
        where: { communityId: s.communityId, status: 'ACTIVE', userId: { not: userId } }, select: { userId: true },
      });
      for (let i = 0; i < members.length; i += 500) {
        await this.prisma.db.notification.createMany({
          data: members.slice(i, i + 500).map((m) => ({ userId: m.userId, kind: 'live.started', params: { title: view.title, name: view.host.name }, href: `/live/${id}` })),
        });
      }
    }
    return { status: 'LIVE' };
  }

  async end(id: string, userId: string) {
    await this.hosting(id, userId);
    await this.finish(id);
    return { status: 'ENDED' };
  }

  private async finish(id: string) {
    const s = await this.prisma.db.liveStream.update({ where: { id }, data: { status: 'ENDED', endedAt: new Date() } });
    this.stage.delete(id);
    await this.recordings.stop({ streamId: id });
    await this.media.closeRoom(rooms.stream(id));
    if (s.ingressId) await this.media.deleteIngest(s.ingressId);
    this.hub.publish(`stream:${id}`, 'stream.state', { status: 'ENDED' });
    if (s.communityId) this.hub.publish(`community:${s.communityId}`, 'live.ended', { id });
  }

  private async name(userId: string) {
    const p = await this.prisma.db.userProfile.findUnique({ where: { userId }, select: { displayName: true } });
    return p?.displayName ?? 'FAITH';
  }

  /** The host's pass: camera, microphone and screen into the broadcast room. */
  async hostToken(id: string, userId: string) {
    const s = await this.hosting(id, userId);
    if (s.status === 'ENDED') throw conflict('STREAM_ENDED');
    this.media.assert();
    const token = await this.media.token({
      room: rooms.stream(id), identity: userId, name: await this.name(userId), publish: ['camera', 'microphone', 'screen'], data: true,
      metadata: { role: 'host' },
    });
    return { url: this.media.url, token };
  }

  /**
   * A viewer's pass: receive only, hidden from the room. People the host invited on stage get a
   * pass that may also send camera, microphone and screen.
   */
  async viewerToken(id: string, userId: string | null) {
    const w = await this.access.watchable(id, userId);
    if (w.stream.status !== 'LIVE' && !w.host) throw conflict('STREAM_NOT_LIVE');
    this.media.assert();
    const onStage = !!userId && !!this.stage.get(id)?.has(userId);
    const token = await this.media.token({
      room: rooms.stream(id),
      // Each watching tab is its own hidden seat, so two tabs never push each other out; on stage
      // the account itself is the identity, which is how the host sends a guest back.
      identity: onStage && userId ? userId : `viewer_${randomToken(9)}`,
      name: userId ? await this.name(userId) : 'Viewer',
      publish: onStage ? ['camera', 'microphone', 'screen'] : [],
      data: false,
      hidden: !onStage,
      metadata: { role: onStage ? 'guest' : 'viewer' },
    });
    return { url: this.media.url, token, onStage };
  }

  /**
   * The host brings a signed-in viewer on stage, or sends them back to watching. A guest may also
   * step down by themselves; their page then reconnects as a viewer.
   */
  async setStage(id: string, actorId: string, targetId: string, on: boolean) {
    const stepDown = actorId === targetId && !on;
    const s = stepDown ? await this.prisma.db.liveStream.findUnique({ where: { id } }) : await this.hosting(id, actorId);
    if (!s) throw notFound('STREAM_NOT_FOUND');
    if (targetId === s.hostId) throw badRequest('VALIDATION');
    if (stepDown) {
      this.stage.get(id)?.delete(targetId);
      this.hub.toUser(targetId, 'stage.removed', { streamId: id, title: s.title });
      return { status: 'ok' };
    }
    if (s.status !== 'LIVE') throw conflict('STREAM_NOT_LIVE');
    const w = await this.access.watch(id, targetId);
    if (!w.allowed) throw forbidden('STREAM_MEMBERS_ONLY');
    let set = this.stage.get(id);
    if (!set) this.stage.set(id, (set = new Set()));
    if (on) {
      if (set.size >= 5 && !set.has(targetId)) throw conflict('STAGE_FULL');
      set.add(targetId);
    } else {
      set.delete(targetId);
      await this.media.removeParticipant(rooms.stream(id), targetId);
    }
    this.hub.toUser(targetId, on ? 'stage.invite' : 'stage.removed', { streamId: id, title: s.title });
    return { status: 'ok' };
  }

  /** OBS, vMix and phone apps stream over RTMP: an address and a key, made once per broadcast. */
  async ingest(id: string, userId: string) {
    const s = await this.hosting(id, userId);
    if (s.status === 'ENDED') throw conflict('STREAM_ENDED');
    if (s.ingressId && s.ingressUrl && s.streamKey) return { url: s.ingressUrl, streamKey: decrypt(s.streamKey) };
    const made = await this.media.createIngest(rooms.stream(id), `obs_${userId}`, await this.name(userId));
    await this.prisma.db.liveStream.update({
      where: { id }, data: { ingressId: made.ingressId, ingressUrl: made.url, streamKey: encrypt(made.streamKey) },
    });
    return { url: made.url, streamKey: made.streamKey };
  }

  // --- Live chat ------------------------------------------------------------

  async chat(id: string, userId: string | null) {
    await this.access.watchable(id, userId);
    const rows = await this.prisma.db.liveChatMessage.findMany({
      where: { streamId: id, status: 'VISIBLE', authorId: { notIn: await this.safety.hiddenFrom(userId) } }, orderBy: { createdAt: 'desc' }, take: 100, include: { author: person },
    });
    return rows.reverse().map((m) => ({ id: m.id, body: m.body, createdAt: m.createdAt, author: named(m.author) }));
  }

  async say(id: string, userId: string, body: string) {
    const w = await this.access.watchable(id, userId);
    if (w.stream.status === 'ENDED') throw conflict('STREAM_ENDED');
    const text = cleanText(body).slice(0, 500);
    if (!text) throw badRequest('VALIDATION');
    const key = `${userId}:${id}`;
    const now = Date.now();
    const times = (this.recent.get(key) ?? []).filter((t) => now - t < 10_000);
    if (times.length >= 5) throw tooMany('SLOW_DOWN');
    this.recent.set(key, [...times, now]);
    if (this.recent.size > 20_000) for (const [k, v] of this.recent) if (v.every((t) => now - t >= 10_000)) this.recent.delete(k);
    const m = await this.prisma.db.liveChatMessage.create({ data: { streamId: id, authorId: userId, body: text }, include: { author: person } });
    const view = { id: m.id, body: m.body, createdAt: m.createdAt, author: named(m.author) };
    this.hub.publish(`stream:${id}`, 'chat.new', view);
    return view;
  }

  async unsay(messageId: string, userId: string) {
    const m = await this.prisma.db.liveChatMessage.findUnique({ where: { id: messageId } });
    if (!m || m.status !== 'VISIBLE') throw notFound('MESSAGE_NOT_FOUND');
    if (m.authorId !== userId) {
      const w = await this.access.watch(m.streamId, userId);
      if (!w.moderator) throw forbidden('COMMUNITY_MODERATOR_REQUIRED');
    }
    await this.prisma.db.liveChatMessage.update({ where: { id: messageId }, data: { status: 'REMOVED' } });
    this.hub.publish(`stream:${m.streamId}`, 'chat.delete', { id: messageId });
    return { status: 'ok' };
  }
}
