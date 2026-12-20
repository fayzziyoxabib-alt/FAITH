/**
 * Recordings of finished broadcasts and online lessons, for the people who answer for them: the
 * host, and the owners and administrators of the campus the host teaches at. Each has a private
 * link. Forty-eight hours after the end everything goes: the file, this record, the broadcast with
 * its chat, and the meeting.
 *
 * The media server records the room straight into FAITH's own storage, so the video never passes
 * through the API. That needs S3 storage (R2); without it recording is simply unavailable.
 */
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CAMPUS_ORG_TYPES, FOUNDER_ROLE, RECORDING_HOURS } from '@faith/config';
import type { LiveRecording, Prisma } from '@faith/database';
import { StorageService } from '../core/adapters';
import { randomToken } from '../core/crypto';
import { conflict, notFound } from '../core/errors';
import { logger } from '../core/logger';
import { MediaService, rooms } from '../core/media.service';
import { PrismaService } from '../core/prisma.service';

const KEEP_MS = RECORDING_HOURS * 3_600_000;
const SWEEP_MS = 5 * 60_000;
/** A recording nobody can tell the state of (the media server forgot it) is given up after this. */
const LOST_MS = 14 * 3_600_000;
/** A file with no record (its host's account is gone, say) is deleted once it is this old. */
const ORPHAN_MS = 3 * 86_400_000;
const ORPHANS_EVERY_MS = 6 * 3_600_000;

type Source = { kind: 'stream' | 'meeting'; id: string; title: string; hostId: string };

@Injectable()
export class RecordingsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private orphansAt = 0;

  constructor(private readonly prisma: PrismaService, private readonly media: MediaService, private readonly storage: StorageService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((err: Error) => logger.warn({ err: err.message }, 'recordings sweep failed')), SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** The verified campus this person teaches at or runs, if any. */
  async campusOf(userId: string) {
    const m = await this.prisma.db.organizationMember.findFirst({
      where: { userId, role: { in: ['OWNER', 'ADMIN', 'MANAGER', 'TEACHER'] }, org: { status: 'VERIFIED', type: { in: [...CAMPUS_ORG_TYPES] } } },
      orderBy: { createdAt: 'asc' }, select: { orgId: true },
    });
    return m?.orgId ?? null;
  }

  /** Starts recording a room, once. Throws RECORDING_UNAVAILABLE when the media server will not. */
  async start(s: Source): Promise<LiveRecording> {
    const where = s.kind === 'stream' ? { streamId: s.id } : { meetingId: s.id };
    const running = await this.prisma.db.liveRecording.findFirst({ where: { ...where, status: 'RECORDING' } });
    if (running) return running;
    const token = randomToken(24);
    const fileKey = `private/recordings/${token}.mp4`;
    const room = s.kind === 'stream' ? rooms.stream(s.id) : rooms.meeting(s.id);
    const egressId = await this.media.startRecording(room, fileKey);
    return this.prisma.db.liveRecording.create({
      data: { ...where, token, title: s.title, hostId: s.hostId, orgId: await this.campusOf(s.hostId), egressId, fileKey },
    });
  }

  /** The same, for recording that starts by itself: a broadcast must never fail because of it. */
  async tryStart(s: Source) {
    try {
      return await this.start(s);
    } catch (err) {
      logger.warn({ err: (err as Error).message, kind: s.kind, id: s.id }, 'recording did not start');
      await this.prisma.db.notification.create({ data: { userId: s.hostId, kind: 'recording.failed', params: { title: s.title }, href: '/app/recordings' } }).catch(() => {});
      return null;
    }
  }

  async stop(where: { streamId: string } | { meetingId: string }) {
    const rows = await this.prisma.db.liveRecording.findMany({ where: { ...where, status: 'RECORDING' } });
    for (const r of rows) {
      if (r.egressId) await this.media.stopRecording(r.egressId);
      const endedAt = r.endedAt ?? new Date();
      await this.prisma.db.liveRecording.update({ where: { id: r.id }, data: { endedAt, expiresAt: new Date(endedAt.getTime() + KEEP_MS) } });
    }
    return rows.length;
  }

  /** Asks the media server how the open ones are doing, and tells people when theirs can be watched. */
  private async settle(where: Prisma.LiveRecordingWhereInput = {}) {
    const open = await this.prisma.db.liveRecording.findMany({ where: { ...where, status: 'RECORDING' }, take: 50 });
    await Promise.all(open.map(async (r) => {
      const state = r.egressId ? await this.media.recordingState(r.egressId) : 'unknown';
      if (state === 'running') return;
      if (state === 'unknown' && Date.now() - r.startedAt.getTime() < LOST_MS) return;
      const endedAt = r.endedAt ?? new Date();
      const expiresAt = new Date(endedAt.getTime() + KEEP_MS);
      if (typeof state === 'string') {
        await this.prisma.db.liveRecording.update({ where: { id: r.id }, data: { status: 'FAILED', endedAt, expiresAt } });
        return;
      }
      const claimed = await this.prisma.db.liveRecording.updateMany({
        where: { id: r.id, status: 'RECORDING' }, data: { status: 'READY', endedAt, expiresAt, sizeBytes: state.sizeBytes, durationSec: state.durationSec },
      });
      if (!claimed.count) return;
      const managers = r.orgId ? await this.prisma.db.organizationMember.findMany({ where: { orgId: r.orgId, role: { in: ['OWNER', 'ADMIN'] } }, select: { userId: true } }) : [];
      const people = new Set([r.hostId, ...managers.map((m) => m.userId)]);
      await this.prisma.db.notification.createMany({ data: [...people].map((userId) => ({ userId, kind: 'recording.ready', params: { title: r.title }, href: `/recordings/${r.token}` })) });
    }));
  }

  /** Deletes for good what has been over for 48 hours. A file that will not go is tried again later. */
  async sweep(now = new Date()) {
    await this.settle();
    const old = new Date(now.getTime() - KEEP_MS);
    const expired = await this.prisma.db.liveRecording.findMany({ where: { expiresAt: { lte: now } }, take: 200 });
    let deleted = 0;
    for (const r of expired) {
      try {
        await this.storage.store.remove(r.fileKey);
        await this.prisma.db.liveRecording.delete({ where: { id: r.id } });
        deleted += 1;
      } catch (err) {
        logger.warn({ err: (err as Error).message, id: r.id }, 'recording not deleted yet');
      }
    }
    await this.orphans(now).catch((err: Error) => logger.warn({ err: err.message }, 'orphan recordings not checked'));
    const [streams, meetings] = await Promise.all([
      this.prisma.db.liveStream.deleteMany({ where: { status: 'ENDED', endedAt: { lte: old } } }),
      this.prisma.db.meeting.deleteMany({ where: { endedAt: { lte: old } } }),
    ]);
    if (deleted || streams.count || meetings.count) logger.info({ recordings: deleted, streams: streams.count, meetings: meetings.count }, 'finished broadcasts deleted after 48 hours');
    return { recordings: deleted, streams: streams.count, meetings: meetings.count };
  }

  private async orphans(now: Date) {
    if (now.getTime() - this.orphansAt < ORPHANS_EVERY_MS) return;
    this.orphansAt = now.getTime();
    const old = (await this.storage.store.list('private/recordings/')).filter((o) => now.getTime() - o.modifiedAt.getTime() > ORPHAN_MS);
    if (!old.length) return;
    const known = new Set((await this.prisma.db.liveRecording.findMany({ where: { fileKey: { in: old.map((o) => o.key) } }, select: { fileKey: true } })).map((r) => r.fileKey));
    for (const o of old) if (!known.has(o.key)) await this.storage.store.remove(o.key);
  }

  // --- Watching ------------------------------------------------------------------------------

  private async founder(userId: string) {
    return (await this.prisma.db.userRole.count({ where: { userId, role: { key: FOUNDER_ROLE } } })) > 0;
  }

  private view(r: LiveRecording & { host: { profile: { displayName: string } | null }; org: { name: string } | null }, userId: string, manager: boolean) {
    return {
      id: r.id, token: r.token, title: r.title, kind: r.streamId ? 'stream' : 'meeting', status: r.status, host: r.host.profile?.displayName ?? 'FAITH', org: r.org?.name ?? null,
      durationSec: r.durationSec, startedAt: r.startedAt, endedAt: r.endedAt, expiresAt: r.expiresAt, canDelete: manager || r.hostId === userId,
    };
  }

  private readonly include = { host: { select: { profile: { select: { displayName: true } } } }, org: { select: { name: true } } } as const;

  /** The person's own recordings, and those of every campus they run. The founder sees all. */
  async list(userId: string) {
    const [all, runs] = await Promise.all([
      this.founder(userId),
      this.prisma.db.organizationMember.findMany({ where: { userId, role: { in: ['OWNER', 'ADMIN'] } }, select: { orgId: true } }),
    ]);
    const orgs = runs.map((m) => m.orgId);
    const where: Prisma.LiveRecordingWhereInput = all ? {} : { OR: [{ hostId: userId }, { orgId: { in: orgs } }] };
    await this.settle(where);
    const rows = await this.prisma.db.liveRecording.findMany({ where: { ...where, OR: undefined, AND: [where, { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }] }, orderBy: { startedAt: 'desc' }, take: 100, include: this.include });
    return { available: this.media.canRecord, items: rows.map((r) => this.view(r, userId, all || (!!r.orgId && orgs.includes(r.orgId)))) };
  }

  /** Whoever holds the private link may watch, signed in, until it expires. */
  async open(token: string, userId: string) {
    const r = await this.prisma.db.liveRecording.findUnique({ where: { token }, include: this.include });
    if (!r || (r.expiresAt && r.expiresAt <= new Date())) throw notFound('RECORDING_NOT_FOUND');
    if (r.status === 'RECORDING') await this.settle({ id: r.id });
    const fresh = r.status === 'RECORDING' ? await this.prisma.db.liveRecording.findUniqueOrThrow({ where: { token }, include: this.include }) : r;
    return this.view(fresh, userId, false);
  }

  async fileKey(token: string) {
    const r = await this.prisma.db.liveRecording.findUnique({ where: { token } });
    if (!r || (r.expiresAt && r.expiresAt <= new Date())) throw notFound('RECORDING_NOT_FOUND');
    if (r.status !== 'READY') throw conflict('RECORDING_NOT_READY');
    return r.fileKey;
  }

  /** The host, the campus's owners and administrators, and the founder may delete one early. */
  async remove(id: string, userId: string) {
    const r = await this.prisma.db.liveRecording.findUnique({ where: { id } });
    if (!r) throw notFound('RECORDING_NOT_FOUND');
    const runs = r.orgId ? await this.prisma.db.organizationMember.count({ where: { orgId: r.orgId, userId, role: { in: ['OWNER', 'ADMIN'] } } }) : 0;
    if (r.hostId !== userId && !runs && !(await this.founder(userId))) throw notFound('RECORDING_NOT_FOUND');
    if (r.status === 'RECORDING' && r.egressId) await this.media.stopRecording(r.egressId);
    await this.storage.store.remove(r.fileKey);
    await this.prisma.db.liveRecording.delete({ where: { id } });
    return { status: 'ok' };
  }
}
