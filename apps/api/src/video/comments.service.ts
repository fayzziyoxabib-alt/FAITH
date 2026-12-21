/**
 * Comments under videos, like on a video site: newest first with the uploader's pinned pick on
 * top, and one level of replies. Whoever may watch the video may read them; a signed-in viewer
 * may write while the uploader keeps comments on. The author or the uploader deletes a comment;
 * a moderator takes it down. The uploader hears about new comments, a commenter about replies.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@faith/database';
import { mayWork, type AuthContext } from '../auth/context';
import { badRequest, conflict, forbidden, notFound, tooMany } from '../core/errors';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { SafetyService } from '../safety/safety.service';
import { VideoService } from './video.service';

const TOP_PAGE = 20;
const REPLY_PAGE = 50;
/** Per person, across all videos: a burst this big in ten minutes is a flood, not a conversation. */
const BURST = { count: 20, windowMs: 10 * 60_000 };
/** The same words twice within this window are one double-click, not two comments. */
const REPEAT_MS = 60_000;
const MODERATE = 'admin.marketplace.moderate';

const view = {
  id: true, body: true, createdAt: true, pinnedAt: true, parentId: true, authorId: true,
  author: {
    select: {
      status: true,
      profile: { select: { displayName: true, username: true, avatarKey: true } },
      badge: { select: { kind: true, status: true } },
    },
  },
  _count: { select: { replies: { where: { status: 'VISIBLE' } } } },
} satisfies Prisma.VideoCommentSelect;
type Row = Prisma.VideoCommentGetPayload<{ select: typeof view }>;

type Viewer = { id: string | null; isOwner: boolean; canModerate: boolean; mayWork: boolean };

@Injectable()
export class VideoCommentsService {
  constructor(private readonly prisma: PrismaService, private readonly videos: VideoService, private readonly audit: AuditService, private readonly safety: SafetyService) {}

  private viewer(a: AuthContext | undefined, ownerId: string): Viewer {
    return { id: a?.user.id ?? null, isOwner: !!a && a.user.id === ownerId, canModerate: !!a?.permissions.has(MODERATE), mayWork: !!a && mayWork(a) };
  }

  private shape(c: Row, ownerId: string, v: Viewer) {
    const gone = c.author.status === 'DELETED';
    const mine = v.id === c.authorId;
    return {
      id: c.id, body: c.body, createdAt: c.createdAt, pinned: !!c.pinnedAt, parentId: c.parentId,
      replies: c._count.replies,
      author: {
        id: gone ? null : c.authorId,
        name: gone ? null : c.author.profile?.displayName ?? null,
        username: gone ? null : c.author.profile?.username ?? null,
        avatarKey: gone ? null : c.author.profile?.avatarKey ?? null,
        badge: !gone && c.author.badge?.status === 'VERIFIED' ? c.author.badge.kind : null,
        uploader: c.authorId === ownerId,
      },
      mine,
      canDelete: mine || v.isOwner || v.canModerate,
    };
  }

  /**
   * One page of comments: the top level (pinned first, then newest), or with `parent` that
   * comment's replies in the order they came. `cursor` is the last id of the previous page.
   */
  async list(videoId: string, a: AuthContext | undefined, opts: { cursor?: string; parent?: string }) {
    const video = await this.videos.watchable(videoId, a?.user.id);
    const v = this.viewer(a, video.ownerId);
    const db = this.prisma.db;
    const page = opts.parent ? REPLY_PAGE : TOP_PAGE;
    const seen = { authorId: { notIn: await this.safety.hiddenFrom(a?.user.id) } };
    const where: Prisma.VideoCommentWhereInput = opts.parent
      ? { ...seen, videoId, parentId: opts.parent, status: 'VISIBLE', parent: { status: 'VISIBLE' } }
      : { ...seen, videoId, parentId: null, status: 'VISIBLE' };
    const orderBy: Prisma.VideoCommentOrderByWithRelationInput[] = opts.parent
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ pinnedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }];
    const rows = await db.videoComment.findMany({
      where, orderBy, take: page + 1, select: view,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const more = rows.length > page;
    const items = rows.slice(0, page);
    const total = opts.parent ? undefined : await this.count(videoId);
    return {
      items: items.map((c) => this.shape(c, video.ownerId, v)),
      next: more ? items[items.length - 1]!.id : null,
      ...(total === undefined ? {} : { total }),
      viewer: { signedIn: !!v.id, canComment: !!v.id && v.mayWork && video.commentsOn && video.status === 'VISIBLE', commentsOn: video.commentsOn, isOwner: v.isOwner },
    };
  }

  /** Visible comments and visible replies under visible comments. */
  private count(videoId: string) {
    return this.prisma.db.videoComment.count({
      where: { videoId, status: 'VISIBLE', OR: [{ parentId: null }, { parent: { status: 'VISIBLE' } }] },
    });
  }

  async create(videoId: string, a: AuthContext, input: { body: string; parentId?: string }) {
    const video = await this.videos.watchable(videoId, a.user.id);
    if (video.status !== 'VISIBLE') throw conflict('VIDEO_NOT_VISIBLE');
    if (!video.commentsOn) throw forbidden('COMMENTS_OFF');
    const db = this.prisma.db;
    const userId = a.user.id;

    // A reply to a reply joins the same thread.
    let parent: { id: string; authorId: string } | null = null;
    if (input.parentId) {
      const p = await db.videoComment.findUnique({ where: { id: input.parentId }, select: { id: true, videoId: true, parentId: true, authorId: true, status: true } });
      if (!p || p.videoId !== videoId || p.status !== 'VISIBLE') throw notFound('COMMENT_NOT_FOUND');
      if (p.parentId) {
        const top = await db.videoComment.findUnique({ where: { id: p.parentId }, select: { id: true, authorId: true, status: true } });
        if (!top || top.status !== 'VISIBLE') throw notFound('COMMENT_NOT_FOUND');
        parent = { id: top.id, authorId: p.authorId };
      } else parent = { id: p.id, authorId: p.authorId };
    }

    const now = Date.now();
    const recent = await db.videoComment.findMany({
      where: { authorId: userId, createdAt: { gte: new Date(now - BURST.windowMs) } },
      orderBy: { createdAt: 'desc' }, take: BURST.count, select: { id: true, videoId: true, parentId: true, body: true, createdAt: true },
    });
    const repeat = recent.find((c) => c.videoId === videoId && c.parentId === (parent?.id ?? null) && c.body === input.body && now - c.createdAt.getTime() < REPEAT_MS);
    if (repeat) {
      const row = await db.videoComment.findUniqueOrThrow({ where: { id: repeat.id }, select: view });
      return this.shape(row, video.ownerId, this.viewer(a, video.ownerId));
    }
    if (recent.length >= BURST.count) throw tooMany('COMMENT_TOO_FAST');

    const row = await this.prisma.tx(async (tx) => {
      const c = await tx.videoComment.create({ data: { videoId, authorId: userId, parentId: parent?.id ?? null, body: input.body }, select: view });
      const who = c.author.profile?.displayName ?? '';
      // A reply's link opens its thread: the page scrolls to the top-level comment and expands it.
      const href = `/videos/${videoId}#comment-${parent?.id ?? c.id}`;
      // The uploader hears about new comments; the person answered hears about the reply.
      if (!parent && video.ownerId !== userId) {
        await tx.notification.create({ data: { userId: video.ownerId, kind: 'video.comment', params: { title: video.title, name: who }, href } });
      }
      if (parent && parent.authorId !== userId) {
        await tx.notification.create({ data: { userId: parent.authorId, kind: 'video.reply', params: { title: video.title, name: who }, href } });
      }
      return c;
    });
    return this.shape(row, video.ownerId, this.viewer(a, video.ownerId));
  }

  /** The author or the uploader deletes it, replies too. A moderator takes it down, on the record. */
  async remove(videoId: string, commentId: string, a: AuthContext) {
    const db = this.prisma.db;
    const c = await db.videoComment.findUnique({ where: { id: commentId }, select: { id: true, videoId: true, authorId: true, status: true, video: { select: { ownerId: true } } } });
    if (!c || c.videoId !== videoId || c.status !== 'VISIBLE') throw notFound('COMMENT_NOT_FOUND');
    const own = c.authorId === a.user.id || c.video.ownerId === a.user.id;
    if (own) {
      await db.videoComment.delete({ where: { id: c.id } });
      return { status: 'ok' };
    }
    if (!a.permissions.has(MODERATE)) throw forbidden('MISSING_PERMISSION');
    await this.prisma.tx(async (tx) => {
      await tx.videoComment.updateMany({ where: { OR: [{ id: c.id }, { parentId: c.id }] }, data: { status: 'REMOVED' } });
      await this.audit.record({ actor: { id: a.user.id }, action: 'video.comment_removed', resourceType: 'VideoComment', resourceId: c.id, metadata: { videoId, authorId: c.authorId } }, tx);
    });
    return { status: 'ok' };
  }

  /** The uploader pins one top-level comment; pinning another replaces it. */
  async pin(videoId: string, commentId: string, a: AuthContext, pinned: boolean) {
    const db = this.prisma.db;
    const c = await db.videoComment.findUnique({ where: { id: commentId }, select: { id: true, videoId: true, parentId: true, status: true, video: { select: { ownerId: true } } } });
    if (!c || c.videoId !== videoId || c.status !== 'VISIBLE') throw notFound('COMMENT_NOT_FOUND');
    if (c.video.ownerId !== a.user.id) throw forbidden('VIDEO_OWNER_ONLY');
    if (c.parentId) throw badRequest('REPLY_NOT_PINNABLE');
    await this.prisma.tx(async (tx) => {
      await tx.videoComment.updateMany({ where: { videoId, pinnedAt: { not: null } }, data: { pinnedAt: null } });
      if (pinned) await tx.videoComment.update({ where: { id: c.id }, data: { pinnedAt: new Date() } });
    });
    return { id: c.id, pinned };
  }
}
