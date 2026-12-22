/**
 * Keeping people safe from each other: reports about content or a person, answered by staff in
 * Admin > Moderation, and blocks. A block hides everything the blocked person writes from the
 * blocker and stops direct messages both ways. Phone app stores require both of a social app.
 */
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/context';
import { badRequest, forbidden, notFound } from '../core/errors';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { RealtimeHub } from '../realtime/hub';

export const REPORT_KINDS = ['USER', 'CHAT_MESSAGE', 'DIRECT_MESSAGE', 'POST', 'POST_COMMENT', 'VIDEO', 'VIDEO_COMMENT', 'STREAM', 'STREAM_MESSAGE', 'COURSE', 'COMMUNITY'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_REASONS = ['SPAM', 'ABUSE', 'HATE', 'SEXUAL', 'VIOLENCE', 'SCAM', 'COPYRIGHT', 'OTHER'] as const;

type Target = { authorId: string | null; excerpt: string };

@Injectable()
export class SafetyService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly hub: RealtimeHub) {}

  // --- Blocks ---------------------------------------------------------------

  /** The people whose words this person does not want to see. */
  async hiddenFrom(userId: string | null | undefined): Promise<string[]> {
    if (!userId) return [];
    const rows = await this.prisma.db.userBlock.findMany({ where: { blockerId: userId }, select: { blockedId: true } });
    return rows.map((r) => r.blockedId);
  }

  /** Throws when either of the two has blocked the other. */
  async mayMessage(userId: string, others: string[]) {
    const hit = await this.prisma.db.userBlock.findFirst({
      where: { OR: [{ blockerId: userId, blockedId: { in: others } }, { blockerId: { in: others }, blockedId: userId }] },
      select: { blockerId: true },
    });
    if (hit) throw forbidden(hit.blockerId === userId ? 'YOU_BLOCKED_THEM' : 'CANNOT_MESSAGE');
  }

  async blocks(userId: string) {
    const rows = await this.prisma.db.userBlock.findMany({
      where: { blockerId: userId }, orderBy: { createdAt: 'desc' },
      select: { createdAt: true, blocked: { select: { id: true, profile: { select: { displayName: true, username: true, avatarKey: true } } } } },
    });
    return rows.map((r) => ({ id: r.blocked.id, profile: r.blocked.profile, blockedAt: r.createdAt }));
  }

  async block(userId: string, targetId: string) {
    if (userId === targetId) throw badRequest('CANNOT_BLOCK_SELF');
    if (!(await this.prisma.db.user.count({ where: { id: targetId, status: { not: 'DELETED' } } }))) throw notFound('USER_NOT_FOUND');
    await this.prisma.db.userBlock.upsert({
      where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } }, update: {}, create: { blockerId: userId, blockedId: targetId },
    });
    return { status: 'ok' };
  }

  async unblock(userId: string, targetId: string) {
    await this.prisma.db.userBlock.deleteMany({ where: { blockerId: userId, blockedId: targetId } });
    return { status: 'ok' };
  }

  // --- Reports --------------------------------------------------------------

  async report(userId: string, input: { kind: ReportKind; targetId: string; reason: string; note?: string }) {
    const target = await this.target(input.kind, input.targetId, userId);
    if (!target) throw notFound('REPORT_TARGET_NOT_FOUND');
    if (target.authorId === userId) throw badRequest('CANNOT_REPORT_SELF');
    const data = { reason: input.reason, note: input.note?.trim() || null };
    const key = { reporterId: userId, kind: input.kind, targetId: input.targetId };
    await this.prisma.db.contentReport.upsert({
      where: { reporterId_kind_targetId: key },
      // Reported again after a decision: it goes back to the queue.
      update: { ...data, status: 'OPEN', decidedById: null, decidedAt: null },
      create: { ...key, ...data, authorId: target.authorId, excerpt: target.excerpt.slice(0, 500) },
    });
    return { status: 'ok' };
  }

  /** What is being reported, or null when there is no such thing or the reporter cannot see it. */
  private async target(kind: ReportKind, id: string, userId: string): Promise<Target | null> {
    const db = this.prisma.db;
    switch (kind) {
      case 'USER': {
        const u = await db.user.findUnique({ where: { id }, select: { id: true, status: true, profile: { select: { displayName: true, username: true, bio: true } } } });
        return u && u.status !== 'DELETED' ? { authorId: u.id, excerpt: [u.profile?.displayName, u.profile?.username && `@${u.profile.username}`, u.profile?.bio].filter(Boolean).join(' · ') } : null;
      }
      case 'CHAT_MESSAGE': {
        const m = await db.channelMessage.findUnique({ where: { id }, include: { channel: { include: { community: { select: { visibility: true, members: { where: { userId, status: 'ACTIVE' }, select: { userId: true } } } } } } } });
        return m && (m.channel.community.visibility === 'PUBLIC' || m.channel.community.members.length) ? { authorId: m.authorId, excerpt: m.body } : null;
      }
      case 'DIRECT_MESSAGE': {
        const m = await db.message.findFirst({ where: { id, conversation: { participants: { some: { userId } } } } });
        return m && { authorId: m.senderId, excerpt: m.body };
      }
      case 'POST': {
        const p = await db.post.findUnique({ where: { id } });
        return p && { authorId: p.authorId, excerpt: `${p.title}\n${p.body}` };
      }
      case 'POST_COMMENT': {
        const c = await db.comment.findUnique({ where: { id } });
        return c && { authorId: c.authorId, excerpt: c.body };
      }
      case 'VIDEO': {
        const v = await db.video.findUnique({ where: { id } });
        return v && { authorId: v.ownerId, excerpt: `${v.title}\n${v.description}` };
      }
      case 'VIDEO_COMMENT': {
        const c = await db.videoComment.findUnique({ where: { id } });
        return c && { authorId: c.authorId, excerpt: c.body };
      }
      case 'STREAM': {
        const s = await db.liveStream.findUnique({ where: { id } });
        return s && { authorId: s.hostId, excerpt: `${s.title}\n${s.description}` };
      }
      case 'STREAM_MESSAGE': {
        const m = await db.liveChatMessage.findUnique({ where: { id } });
        return m && { authorId: m.authorId, excerpt: m.body };
      }
      case 'COURSE': {
        const c = await db.course.findUnique({ where: { id } });
        return c && { authorId: c.creatorId, excerpt: `${c.title}\n${c.summary}` };
      }
      case 'COMMUNITY': {
        const c = await db.community.findUnique({ where: { id } });
        return c && { authorId: c.ownerId, excerpt: `${c.name}\n${c.description}` };
      }
    }
  }

  /** For staff: what waits for an answer, oldest first, one row for each thing reported. */
  async open() {
    const who = { select: { id: true, status: true, profile: { select: { displayName: true, username: true } } } } as const;
    const rows = await this.prisma.db.contentReport.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' }, take: 500, include: { reporter: who, author: who } });
    const by = new Map<string, { id: string; kind: string; targetId: string; excerpt: string | null; author: (typeof rows)[number]['author']; since: Date; reasons: string[]; notes: string[]; count: number }>();
    for (const r of rows) {
      const key = `${r.kind}:${r.targetId}`;
      const g = by.get(key) ?? { id: r.id, kind: r.kind, targetId: r.targetId, excerpt: r.excerpt, author: r.author, since: r.createdAt, reasons: [], notes: [], count: 0 };
      g.count += 1;
      if (!g.reasons.includes(r.reason)) g.reasons.push(r.reason);
      if (r.note) g.notes.push(r.note);
      by.set(key, g);
    }
    return [...by.values()];
  }

  /** Answers every open report about the same thing: takes it down, or finds nothing wrong. */
  async decide(a: AuthContext, id: string, remove: boolean) {
    const r = await this.prisma.db.contentReport.findUnique({ where: { id } });
    if (!r) throw notFound('REPORT_NOT_FOUND');
    if (remove) await this.takeDown(r.kind as ReportKind, r.targetId);
    await this.prisma.db.contentReport.updateMany({
      where: { kind: r.kind, targetId: r.targetId, status: 'OPEN' },
      data: { status: remove ? 'ACTIONED' : 'DISMISSED', decidedById: a.user.id, decidedAt: new Date() },
    });
    await this.audit.record({ actor: { id: a.user.id }, action: remove ? 'report.actioned' : 'report.dismissed', resourceType: r.kind, resourceId: r.targetId });
    return { status: 'ok' };
  }

  private async takeDown(kind: ReportKind, id: string) {
    const db = this.prisma.db;
    const gone = { where: { id }, data: { status: 'REMOVED' as const } };
    switch (kind) {
      case 'CHAT_MESSAGE': {
        const m = await db.channelMessage.update(gone);
        this.hub.publish(`channel:${m.channelId}`, 'message.delete', { id });
        return;
      }
      case 'POST': return void (await db.post.update(gone));
      case 'POST_COMMENT': return void (await db.comment.update(gone));
      case 'VIDEO': return void (await db.video.update(gone));
      case 'VIDEO_COMMENT': return void (await db.videoComment.update(gone));
      case 'STREAM_MESSAGE': return void (await db.liveChatMessage.update(gone));
      case 'DIRECT_MESSAGE': return void (await db.message.update({ where: { id }, data: { body: '—' } }));
      case 'COURSE': return void (await db.course.update({ where: { id }, data: { status: 'ARCHIVED' } }));
      // People, communities and broadcasts have their own places in the console, with their own checks.
      default: throw badRequest('REPORT_NEEDS_CONSOLE');
    }
  }
}
