/**
 * Videos anyone can watch, like a channel: a person or an organization uploads an MP4, gives it a
 * title and a cover, and chooses who sees it: everyone, only people with the link, or only the
 * organization's members. The file stays private in storage and streams in slices.
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type OrgRole } from '@faith/database';
import type { videoBody, videoUpdateBody } from '@faith/validators';
import type { z } from 'zod';
import { StorageService } from '../core/adapters';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { logger } from '../core/logger';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { SellerService } from '../commerce/seller.service';

const PUBLISHERS: OrgRole[] = ['OWNER', 'ADMIN', 'MANAGER', 'TEACHER'];
/** One view per person (or address) per video in this window. */
const VIEW_WINDOW_MS = 6 * 3600_000;

const card = {
  id: true, title: true, thumbKey: true, durationSec: true, views: true, visibility: true, createdAt: true,
  owner: { select: { profile: { select: { displayName: true, username: true, avatarKey: true } } } },
  org: { select: { name: true, slug: true, logoKey: true } },
  /** Set on a paid video: its price, and the product it is bought as. */
  product: { select: { slug: true, status: true, priceFromMinor: true, currency: true, variants: { where: { active: true }, orderBy: { position: 'asc' }, take: 1, select: { id: true } } } },
} satisfies Prisma.VideoSelect;

@Injectable()
export class VideoService {
  /** Recent views, so a reload does not count twice. Bounded: the oldest entries go first. */
  private readonly seen = new Map<string, number>();

  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService, private readonly audit: AuditService, private readonly seller: SellerService) {}

  private async publisherOrg(orgId: string, userId: string) {
    const m = await this.prisma.db.organizationMember.findUnique({
      where: { orgId_userId: { orgId, userId } },
      select: { role: true, org: { select: { status: true } } },
    });
    if (!m || !PUBLISHERS.includes(m.role)) throw forbidden('ORG_ROLE_REQUIRED');
    if (m.org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
  }

  /** The product a paid video is sold as, in the person's own store (opened for them if they have none). */
  private async sell(userId: string, v: { title: string; description: string; thumbKey: string | null }, priceMinor: string, currency: 'UZS' | 'USD') {
    const db = this.prisma.db;
    let store = await db.store.findFirst({ where: { ownerId: userId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
    if (!store) {
      const p = await db.userProfile.findUnique({ where: { userId }, select: { displayName: true } });
      store = await this.seller.createStore(userId, { name: p?.displayName || 'FAITH', currency });
    }
    const product = await this.seller.createProduct(store.id, userId, {
      title: v.title, summary: v.title, description: v.description || v.title, type: 'DIGITAL_LICENSE', currency, tags: ['video'],
      variants: [{ name: v.title, priceMinor, active: true }],
    });
    if (v.thumbKey) await db.product.update({ where: { id: product.id }, data: { coverKey: v.thumbKey } });
    await this.seller.publish(product.id, userId);
    return product.id;
  }

  async create(userId: string, body: z.infer<typeof videoBody>, maySell = false) {
    const paid = !!body.priceMinor && BigInt(body.priceMinor) > 0n;
    if (paid && !maySell) throw forbidden('PLAN_UPGRADE_REQUIRED');
    const db = this.prisma.db;
    const upload = await db.upload.findUnique({ where: { id: body.uploadId } });
    if (!upload || upload.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
    if (upload.mime !== 'video/mp4') throw badRequest('UNSUPPORTED_FILE_TYPE');
    if (await db.video.findFirst({ where: { fileKey: upload.storageKey }, select: { id: true } })) throw conflict('ALREADY_PUBLISHED');
    let thumbKey: string | null = null;
    if (body.thumbUploadId) {
      const t = await db.upload.findUnique({ where: { id: body.thumbUploadId } });
      if (!t || t.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
      if (!t.storageKey.startsWith('public/') || !t.mime.startsWith('image/')) throw badRequest('UNSUPPORTED_FILE_TYPE');
      thumbKey = t.storageKey;
    }
    if (body.orgId) await this.publisherOrg(body.orgId, userId);
    if (body.visibility === 'MEMBERS' && !body.orgId) throw badRequest('ORGANIZATION_REQUIRED');
    const productId = paid ? await this.sell(userId, { title: body.title, description: body.description ?? '', thumbKey }, body.priceMinor!, body.currency ?? 'UZS') : null;
    const v = await db.video.create({
      data: {
        productId,
        ownerId: userId, orgId: body.orgId ?? null, title: body.title, description: body.description ?? '',
        fileKey: upload.storageKey, mime: upload.mime, sizeBytes: upload.sizeBytes, thumbKey, visibility: body.visibility,
      },
      select: card,
    });
    await this.audit.record({ actor: { id: userId }, action: 'video.published', resourceType: 'Video', resourceId: v.id, metadata: { visibility: body.visibility, orgId: body.orgId ?? null, paid } });
    return v;
  }

  /** What a search finds a video by: its title, its description, or whose channel it is on. */
  matching(q: string): Prisma.VideoWhereInput[] {
    const contains = { contains: q, mode: 'insensitive' as const };
    return [{ title: contains }, { description: contains }, { owner: { profile: { displayName: contains } } }, { owner: { profile: { username: contains } } }, { org: { name: contains } }];
  }

  /** The public feed: newest first, with search. */
  async feed(page: number, pageSize: number, q?: string, freeOnly = false) {
    const where: Prisma.VideoWhereInput = { visibility: 'PUBLIC', status: 'VISIBLE', ...(freeOnly ? { productId: null } : {}) };
    if (q) where.OR = this.matching(q);
    const [items, total] = await Promise.all([
      this.prisma.db.video.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: card }),
      this.prisma.db.video.count({ where }),
    ]);
    return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  mine(userId: string) {
    return this.prisma.db.video.findMany({ where: { ownerId: userId, status: { not: 'REMOVED' } }, orderBy: { createdAt: 'desc' }, take: 200, select: { ...card, status: true, description: true, orgId: true, commentsOn: true } });
  }

  /** Who may watch: the uploader always; members-only videos their organization; the rest by visibility. */
  async watchable(id: string, viewerId?: string) {
    const v = await this.prisma.db.video.findUnique({ where: { id } });
    if (!v) throw notFound('VIDEO_NOT_FOUND');
    if (v.ownerId === viewerId) return v;
    if (v.status !== 'VISIBLE') throw notFound('VIDEO_NOT_FOUND');
    if (v.visibility === 'MEMBERS') {
      if (!viewerId || !v.orgId) throw notFound('VIDEO_NOT_FOUND');
      const m = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId: v.orgId, userId: viewerId } }, select: { userId: true } });
      if (!m) throw forbidden('MEMBERS_ONLY');
    }
    return v;
  }

  /** A free video, the uploader's own, or one the person has bought (a refund takes it back). */
  private async unlocked(v: { ownerId: string; productId: string | null }, viewerId?: string, staff = false) {
    if (!v.productId || v.ownerId === viewerId || staff) return true;
    if (!viewerId) return false;
    const e = await this.prisma.db.digitalEntitlement.findFirst({
      where: { userId: viewerId, productId: v.productId, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { id: true },
    });
    return !!e;
  }

  async get(id: string, viewerId?: string, staff = false) {
    const v = await this.watchable(id, viewerId);
    const unlocked = await this.unlocked(v, viewerId, staff);
    const full = await this.prisma.db.video.findUniqueOrThrow({ where: { id: v.id }, select: { ...card, description: true, status: true, ownerId: true, commentsOn: true } });
    // More from the same channel: the organization's when there is one, else the person's.
    const more = await this.prisma.db.video.findMany({
      where: { id: { not: v.id }, status: 'VISIBLE', visibility: 'PUBLIC', ...(v.orgId ? { orgId: v.orgId } : { ownerId: v.ownerId }) },
      orderBy: { createdAt: 'desc' }, take: 8, select: card,
    });
    const { ownerId, ...rest } = full;
    return { ...rest, mine: ownerId === viewerId, locked: !unlocked, more };
  }

  async streamKey(id: string, viewerId?: string, staff = false) {
    const v = await this.watchable(id, viewerId);
    if (!(await this.unlocked(v, viewerId, staff))) throw forbidden('VIDEO_REQUIRES_PURCHASE');
    return v.fileKey;
  }

  /** Counts a view once per viewer per few hours. */
  async view(id: string, viewer: string) {
    const key = `${id}:${viewer}`;
    const now = Date.now();
    const last = this.seen.get(key);
    if (last && now - last < VIEW_WINDOW_MS) return { status: 'ok' };
    this.seen.set(key, now);
    if (this.seen.size > 50_000) {
      for (const k of this.seen.keys()) {
        this.seen.delete(k);
        if (this.seen.size <= 40_000) break;
      }
    }
    await this.prisma.db.video.updateMany({ where: { id, status: 'VISIBLE' }, data: { views: { increment: 1 } } });
    return { status: 'ok' };
  }

  async update(id: string, userId: string, input: z.infer<typeof videoUpdateBody>, maySell = false) {
    const { priceMinor, ...body } = input;
    const v = await this.prisma.db.video.findUnique({ where: { id } });
    if (!v || v.ownerId !== userId || v.status === 'REMOVED') throw notFound('VIDEO_NOT_FOUND');
    if (body.visibility === 'MEMBERS' && !v.orgId) throw badRequest('ORGANIZATION_REQUIRED');
    let productId: string | null | undefined;
    if (priceMinor !== undefined) {
      const paid = !!priceMinor && BigInt(priceMinor) > 0n;
      if (paid && !maySell) throw forbidden('PLAN_UPGRADE_REQUIRED');
      if (!paid && v.productId) {
        // Free from now on: the product stops selling, its past orders stay.
        await this.seller.archive(v.productId, userId);
        productId = null;
      } else if (paid && v.productId) {
        const product = await this.seller.ownedProduct(v.productId, userId);
        const first = product.variants.find((x) => x.active);
        await this.seller.updateProduct(v.productId, userId, { variants: [{ ...(first ? { id: first.id } : {}), name: body.title ?? v.title, priceMinor, active: true }] });
      } else if (paid) {
        productId = await this.sell(userId, { title: body.title ?? v.title, description: body.description ?? v.description, thumbKey: v.thumbKey }, priceMinor, 'UZS');
      }
    }
    return this.prisma.db.video.update({ where: { id }, data: { ...body, ...(productId !== undefined ? { productId } : {}) }, select: card });
  }

  /** The uploader deletes: the record and the file both go. */
  async remove(id: string, userId: string) {
    const v = await this.prisma.db.video.findUnique({ where: { id } });
    if (!v || v.ownerId !== userId) throw notFound('VIDEO_NOT_FOUND');
    if (v.productId) {
      // People who paid keep what they bought: refund them first, or hide the video from the feed.
      if (await this.prisma.db.digitalEntitlement.count({ where: { productId: v.productId, status: 'ACTIVE' } })) throw conflict('VIDEO_HAS_BUYERS');
      await this.seller.archive(v.productId, userId);
    }
    await this.prisma.db.video.delete({ where: { id } });
    await this.prisma.db.upload.deleteMany({ where: { storageKey: v.fileKey, ownerId: userId } });
    await this.storage.store.remove(v.fileKey).catch((err: Error) => logger.warn({ err: err.message, id }, 'video file delete failed'));
    await this.audit.record({ actor: { id: userId }, action: 'video.deleted', resourceType: 'Video', resourceId: id });
    return { status: 'ok' };
  }

  // --- Moderation --------------------------------------------------------------------------

  adminList(status?: string) {
    const where: Prisma.VideoWhereInput = status === 'HIDDEN' || status === 'REMOVED' ? { status } : { status: 'VISIBLE' };
    return this.prisma.db.video.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100, select: { ...card, status: true, owner: { select: { email: true, profile: { select: { displayName: true, username: true } } } } } });
  }

  async moderate(id: string, actorId: string, status: 'VISIBLE' | 'HIDDEN' | 'REMOVED') {
    const v = await this.prisma.db.video.findUnique({ where: { id }, select: { id: true, ownerId: true, title: true, productId: true } });
    if (!v) throw notFound('VIDEO_NOT_FOUND');
    await this.prisma.tx(async (tx) => {
      await tx.video.update({ where: { id }, data: { status } });
      // Taken down, a paid video is no longer sold either; buyers keep what they bought.
      if (status !== 'VISIBLE' && v.productId) await tx.product.updateMany({ where: { id: v.productId, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
      if (status !== 'VISIBLE') {
        await tx.notification.create({ data: { userId: v.ownerId, kind: 'video.moderated', params: { title: v.title, status }, href: '/app/videos' } });
      }
      await this.audit.record({ actor: { id: actorId }, action: 'video.moderated', resourceType: 'Video', resourceId: id, metadata: { status } }, tx);
    });
    return { id, status };
  }
}
