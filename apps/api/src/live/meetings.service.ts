import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LIVE_LIMITS } from '@faith/config';
import { randomInt } from 'node:crypto';
import { randomToken, safeEqual, sha256 } from '../core/crypto';
import { badRequest, conflict, forbidden, gone, notFound, unauthorized } from '../core/errors';
import { MediaService, rooms } from '../core/media.service';
import { PrismaService } from '../core/prisma.service';
import { RealtimeHub } from '../realtime/hub';
import { logger } from '../core/logger';
import { LiveAccess } from './access';
import { cleanText } from './chat.service';
import { RecordingsService } from './recordings.service';

type Meeting = NonNullable<Awaited<ReturnType<PrismaService['db']['meeting']['findUnique']>>>;
export type MeetingRole = 'host' | 'cohost' | 'member' | 'guest';

const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
/** A code people can read out loud: three groups of letters, without i, l and o. */
const newCode = () => [3, 4, 3].map((n) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
export const CODE_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
/** A call room stays this long after the last person leaves, so a dropped call can come back. */
const ROOM_LINGER_S = 10 * 60;
/** A call that started this long ago and has no room on the media server is over. */
const SETTLE_AFTER_MS = 2 * 60_000;

const guestName = (raw: unknown) => {
  const name = typeof raw === 'string' ? cleanText(raw).replace(/\s+/g, ' ').slice(0, 40) : '';
  if (name.length < 1) throw badRequest('NAME_REQUIRED');
  return name;
};

/**
 * Meetings the way Zoom and Google Meet work, in the browser: a link, an optional waiting room,
 * guests without an account when the host allows it, and a host who can mute, remove, lock and
 * end. The API decides who gets in; the media server carries the call.
 */
@Injectable()
export class MeetingsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LiveAccess,
    private readonly hub: RealtimeHub,
    private readonly media: MediaService,
    private readonly recordings: RecordingsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.endAbandoned(), 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Ends calls everyone has left, so no list keeps showing a dead call as live. */
  async endAbandoned() {
    try {
      const rows = await this.prisma.db.meeting.findMany({
        where: { endedAt: null, startedAt: { lt: new Date(Date.now() - SETTLE_AFTER_MS) } }, take: 200,
      });
      await this.settle(rows);
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'ending abandoned meetings failed');
    }
  }

  /**
   * A started meeting whose room the media server no longer has (nobody there for ten minutes)
   * is over: it is marked ended. When the media server cannot be asked, nothing changes.
   */
  private async settle(rows: Meeting[]): Promise<Meeting[]> {
    const open = rows.filter((m) => m.startedAt && !m.endedAt && Date.now() - m.startedAt.getTime() > SETTLE_AFTER_MS);
    if (open.length === 0) return rows;
    const live = await this.media.openRooms(open.map((m) => rooms.meeting(m.id)));
    if (!live) return rows;
    const over = new Set(open.filter((m) => !live.has(rooms.meeting(m.id))).map((m) => m.id));
    if (over.size === 0) return rows;
    const endedAt = new Date();
    await this.prisma.db.meeting.updateMany({ where: { id: { in: [...over] }, endedAt: null }, data: { endedAt } });
    for (const id of over) await this.recordings.stop({ meetingId: id });
    return rows.map((m) => (over.has(m.id) ? { ...m, endedAt } : m));
  }

  private async byCode(code: string) {
    if (!CODE_RE.test(code)) throw notFound('MEETING_NOT_FOUND');
    const m = await this.prisma.db.meeting.findUnique({ where: { code } });
    if (!m) throw notFound('MEETING_NOT_FOUND');
    return m;
  }

  private role(m: Meeting, userId?: string | null): MeetingRole | null {
    if (!userId) return null;
    if (m.hostId === userId) return 'host';
    if (m.cohostIds.includes(userId)) return 'cohost';
    return null;
  }

  private async displayName(userId: string) {
    const p = await this.prisma.db.userProfile.findUnique({ where: { userId }, select: { displayName: true } });
    return p?.displayName ?? 'FAITH';
  }

  async create(userId: string, body: {
    title?: string; communityId?: string; scheduledAt?: Date; waitingRoom?: boolean; allowGuests?: boolean; muteOnEntry?: boolean; record?: boolean;
  }, extra: { cohostIds?: string[] } = {}) {
    const open = await this.prisma.db.meeting.count({ where: { hostId: userId, endedAt: null } });
    if (open >= LIVE_LIMITS.openMeetingsPerHost) throw conflict('TOO_MANY_OPEN_MEETINGS');
    // A community meeting is run by its owner or moderators, for its members only.
    if (body.communityId) await this.access.moderating(body.communityId, userId);
    const title = cleanText(body.title ?? '').slice(0, 120) || (await this.displayName(userId));
    // Lessons of a campus are kept for its rector to look at, unless the teacher says otherwise.
    const record = this.media.canRecord && (body.record ?? !!(await this.recordings.campusOf(userId)));
    for (let attempt = 0; ; attempt += 1) {
      try {
        const m = await this.prisma.db.meeting.create({
          data: {
            code: newCode(), title, hostId: userId, communityId: body.communityId ?? null, scheduledAt: body.scheduledAt ?? null,
            waitingRoom: body.waitingRoom ?? false, allowGuests: body.communityId ? false : (body.allowGuests ?? true),
            muteOnEntry: body.muteOnEntry ?? false, record, cohostIds: extra.cohostIds ?? [],
          },
        });
        return this.summary(m, userId);
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002' || attempt >= 4) throw err;
      }
    }
  }

  private async summary(m: Meeting, userId?: string | null) {
    const [host, community] = await Promise.all([
      this.displayName(m.hostId),
      m.communityId ? this.prisma.db.community.findUnique({ where: { id: m.communityId }, select: { slug: true, name: true } }) : null,
    ]);
    return {
      code: m.code, title: m.title, scheduledAt: m.scheduledAt, startedAt: m.startedAt, endedAt: m.endedAt, createdAt: m.createdAt,
      waitingRoom: m.waitingRoom, allowGuests: m.allowGuests, muteOnEntry: m.muteOnEntry, locked: m.locked, record: m.record, canRecord: this.media.canRecord,
      host: { id: m.hostId, name: host }, community, role: this.role(m, userId), media: this.media.enabled,
    };
  }

  /** What the join page shows before anyone is let in. */
  async info(code: string, userId?: string) {
    return this.summary(await this.byCode(code), userId);
  }

  /** Meetings I host, and upcoming meetings of communities I belong to. */
  async mine(userId: string) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const rows = await this.prisma.db.meeting.findMany({
      where: {
        OR: [
          { hostId: userId, OR: [{ endedAt: null }, { endedAt: { gte: since } }] },
          { cohostIds: { has: userId }, endedAt: null },
          { endedAt: null, community: { members: { some: { userId, status: 'ACTIVE' } } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return Promise.all((await this.settle(rows)).map((m) => this.summary(m, userId)));
  }

  /** The host removes a meeting: anyone still in it is sent out, and the link stops working. */
  async remove(code: string, userId: string) {
    const m = await this.managing(code, userId, true);
    await this.recordings.stop({ meetingId: m.id });
    if (!m.endedAt) await this.media.closeRoom(rooms.meeting(m.id));
    await this.prisma.db.meeting.delete({ where: { id: m.id } });
    return { status: 'ok' };
  }

  /** Lets someone in, or puts them in the waiting room. Signed-out guests come only where allowed. */
  async join(code: string, userId: string | null, body: { name?: unknown }) {
    const m = await this.byCode(code);
    if (m.endedAt) throw gone('MEETING_ENDED');
    this.media.assert();
    const role = this.role(m, userId);
    if (!role) {
      if (m.locked) throw forbidden('MEETING_LOCKED');
      if (m.communityId) {
        if (!userId) throw unauthorized();
        await this.access.writable(m.communityId, userId);
      } else if (!userId && !m.allowGuests) {
        throw unauthorized('MEETING_SIGN_IN_REQUIRED');
      }
    }
    const identity = userId ?? `guest_${randomToken(9)}`;
    if (m.removedIdentities.includes(identity)) throw forbidden('REMOVED_FROM_MEETING');
    const name = userId ? await this.displayName(userId) : guestName(body.name);
    const as: MeetingRole = role ?? (userId ? 'member' : 'guest');

    if (m.waitingRoom && !role) {
      const secret = randomToken(18);
      // Knocking again (a reload) replaces the earlier knock instead of queueing twice.
      if (userId) await this.prisma.db.meetingKnock.updateMany({ where: { meetingId: m.id, userId, status: 'WAITING' }, data: { status: 'DENIED', decidedAt: new Date() } });
      const knock = await this.prisma.db.meetingKnock.create({
        data: { meetingId: m.id, userId, name, identity, secretHash: sha256(secret) },
      });
      for (const id of [m.hostId, ...m.cohostIds]) this.hub.toUser(id, 'meeting.knock', { code: m.code, id: knock.id, name });
      return { status: 'waiting' as const, knockId: knock.id, secret };
    }
    return this.admit(m, identity, name, as);
  }

  private async admit(m: Meeting, identity: string, name: string, role: MeetingRole) {
    if (!m.startedAt) await this.prisma.db.meeting.update({ where: { id: m.id }, data: { startedAt: new Date() } });
    const token = await this.media.token({
      room: rooms.meeting(m.id), identity, name, publish: ['camera', 'microphone', 'screen'], data: true,
      metadata: { role }, maxParticipants: LIVE_LIMITS.meeting, departureTimeout: ROOM_LINGER_S,
    });
    return { status: 'ready' as const, url: this.media.url, token, identity, role, muteOnEntry: m.muteOnEntry && role !== 'host' };
  }

  /** A waiting guest asks whether they were let in. Only the browser holding the secret may ask. */
  async knockStatus(code: string, knockId: string, secret: string) {
    const m = await this.byCode(code);
    const k = await this.prisma.db.meetingKnock.findUnique({ where: { id: knockId } });
    if (!k || k.meetingId !== m.id || !secret || !safeEqual(sha256(secret), k.secretHash)) throw notFound('MEETING_NOT_FOUND');
    if (m.endedAt) throw gone('MEETING_ENDED');
    if (k.status === 'WAITING') return { status: 'waiting' as const };
    if (k.status === 'DENIED' || m.removedIdentities.includes(k.identity)) return { status: 'denied' as const };
    return this.admit(m, k.identity, k.name, k.userId ? 'member' : 'guest');
  }

  private async managing(code: string, userId: string, hostOnly = false) {
    const m = await this.byCode(code);
    const role = this.role(m, userId);
    if (!role || (hostOnly && role !== 'host')) throw forbidden('MEETING_HOST_REQUIRED');
    return m;
  }

  async knocks(code: string, userId: string) {
    const m = await this.managing(code, userId);
    return this.prisma.db.meetingKnock.findMany({
      where: { meetingId: m.id, status: 'WAITING', createdAt: { gte: new Date(Date.now() - 3 * 3_600_000) } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, userId: true, createdAt: true },
    });
  }

  async decide(code: string, knockId: string, userId: string, admit: boolean) {
    const m = await this.managing(code, userId);
    const k = await this.prisma.db.meetingKnock.findUnique({ where: { id: knockId } });
    if (!k || k.meetingId !== m.id) throw notFound('MEETING_NOT_FOUND');
    const status = admit ? 'ADMITTED' : 'DENIED';
    await this.prisma.db.meetingKnock.update({ where: { id: knockId }, data: { status, decidedAt: new Date() } });
    if (k.userId) this.hub.toUser(k.userId, 'meeting.decided', { code: m.code, id: k.id, status });
    for (const id of [m.hostId, ...m.cohostIds]) this.hub.toUser(id, 'meeting.knock.done', { code: m.code, id: k.id });
    return { status: 'ok' };
  }

  async moderate(code: string, userId: string, body: { action: 'mute' | 'remove' | 'lock' | 'unlock' | 'end' | 'cohost' | 'record' | 'stopRecord'; identity?: string }) {
    const hostOnly = body.action === 'end' || body.action === 'cohost' || body.action === 'record' || body.action === 'stopRecord';
    const m = await this.managing(code, userId, hostOnly);
    const room = rooms.meeting(m.id);
    const target = body.identity ?? '';
    if ((body.action === 'mute' || body.action === 'remove' || body.action === 'cohost') && !target) throw badRequest('VALIDATION');
    if ((body.action === 'remove' || body.action === 'mute') && target === m.hostId) throw forbidden('CANNOT_MODERATE_OWNER');
    switch (body.action) {
      case 'mute':
        await this.media.muteMicrophone(room, target);
        break;
      case 'remove':
        await this.prisma.db.meeting.update({ where: { id: m.id }, data: { removedIdentities: { push: target } } });
        await this.media.removeParticipant(room, target);
        break;
      case 'lock':
      case 'unlock':
        await this.prisma.db.meeting.update({ where: { id: m.id }, data: { locked: body.action === 'lock' } });
        break;
      case 'cohost': {
        // Guests have no account to hold the role.
        const user = await this.prisma.db.user.findUnique({ where: { id: target }, select: { id: true } });
        if (!user) throw badRequest('VALIDATION');
        if (!m.cohostIds.includes(target)) await this.prisma.db.meeting.update({ where: { id: m.id }, data: { cohostIds: { push: target } } });
        break;
      }
      case 'record':
        if (m.endedAt) throw conflict('MEETING_ENDED');
        await this.recordings.start({ kind: 'meeting', id: m.id, title: m.title, hostId: m.hostId });
        if (!m.record) await this.prisma.db.meeting.update({ where: { id: m.id }, data: { record: true } });
        break;
      case 'stopRecord':
        // Stays off: coming back into the call must not start it again.
        await this.recordings.stop({ meetingId: m.id });
        await this.prisma.db.meeting.update({ where: { id: m.id }, data: { record: false } });
        break;
      case 'end':
        await this.recordings.stop({ meetingId: m.id });
        await this.prisma.db.meeting.update({ where: { id: m.id }, data: { endedAt: new Date() } });
        await this.media.closeRoom(room);
        break;
    }
    return { status: 'ok' };
  }
}
