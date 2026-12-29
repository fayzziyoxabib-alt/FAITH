import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Payment } from '@faith/database';
import { adBody } from '@faith/validators';
import type { z } from 'zod';
import { randomToken } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { PrismaService, Tx } from '../core/prisma.service';
import { Accounts, LedgerService } from '../finance/ledger.service';
import { PaymentsService } from '../payments/payments.service';
import { MeetingsService } from '../live/meetings.service';
import { RealtimeHub } from '../realtime/hub';
import { SafetyService } from '../safety/safety.service';
import { VideoService } from '../video/video.service';

/** The smallest ad budget, per currency: 50,000 soum or $5. */
const AD_MIN_BUDGET: Record<string, bigint> = { UZS: 5_000_000n, USD: 500n };

const person = { select: { id: true, profile: { select: { displayName: true, username: true } } } } as const;

/** Conversations, notifications, global search. */
@Injectable()
export class CommunicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: RealtimeHub,
    private readonly meetings: MeetingsService,
    private readonly safety: SafetyService,
    private readonly videos: VideoService,
  ) {}

  async conversations(userId: string) {
    const rows = await this.prisma.db.conversation.findMany({
      where: { participants: { some: { userId }, none: { userId: { in: await this.safety.hiddenFrom(userId) } } } },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        participants: { include: { user: person } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, createdAt: true, senderId: true } },
      },
    });
    return rows.map((c) => {
      const me = c.participants.find((p) => p.userId === userId);
      const last = c.messages[0];
      return {
        id: c.id, subject: c.subject, updatedAt: c.updatedAt, last,
        others: c.participants.filter((p) => p.userId !== userId).map((p) => p.user),
        unread: !!last && last.senderId !== userId && (!me?.lastReadAt || last.createdAt > me.lastReadAt),
      };
    });
  }

  async start(userId: string, body: { recipientId: string; subject: string; body: string; refType?: string; refId?: string }) {
    if (body.recipientId === userId) throw badRequest('CANNOT_MESSAGE_SELF');
    const recipient = await this.prisma.db.user.findUnique({ where: { id: body.recipientId } });
    if (!recipient || recipient.status !== 'ACTIVE') throw notFound('USER_NOT_FOUND');
    await this.safety.mayMessage(userId, [body.recipientId]);
    const conv = await this.prisma.db.conversation.create({
      data: {
        subject: body.subject, refType: body.refType, refId: body.refId,
        participants: { create: [{ userId, lastReadAt: new Date() }, { userId: body.recipientId }] },
        messages: { create: { senderId: userId, body: body.body } },
      },
    });
    const from = await this.prisma.db.userProfile.findUnique({ where: { userId }, select: { displayName: true } });
    this.hub.toUser(body.recipientId, 'dm.notify', { conversationId: conv.id, from: from?.displayName ?? null, preview: body.body.slice(0, 140) });
    return conv;
  }

  /**
   * A private message to whoever uploaded a video, from anyone who may see its page. One thread
   * per person and video: writing again carries on the same one.
   */
  async messageVideoOwner(videoId: string, userId: string, body: string) {
    const v = await this.videos.watchable(videoId, userId);
    if (v.ownerId === userId) throw badRequest('CANNOT_MESSAGE_SELF');
    const ref = { refType: 'VIDEO', refId: v.id };
    const open = await this.prisma.db.conversation.findFirst({
      where: { ...ref, AND: [{ participants: { some: { userId } } }, { participants: { some: { userId: v.ownerId } } }] },
      orderBy: { createdAt: 'asc' }, select: { id: true },
    });
    if (!open) return { id: (await this.start(userId, { recipientId: v.ownerId, subject: v.title, body, ...ref })).id };
    await this.send(open.id, userId, body);
    return { id: open.id };
  }

  async thread(id: string, userId: string) {
    const conv = await this.prisma.db.conversation.findUnique({
      where: { id },
      include: {
        participants: { include: { user: person } },
        // The latest 200, so a long conversation still shows what was said last.
        messages: { orderBy: { createdAt: 'desc' }, take: 200, include: { sender: person } },
      },
    });
    if (!conv || !conv.participants.some((p) => p.userId === userId)) throw notFound('CONVERSATION_NOT_FOUND');
    await this.prisma.db.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: id, userId } },
      data: { lastReadAt: new Date() },
    });
    return { ...conv, messages: conv.messages.reverse() };
  }

  async send(id: string, userId: string, body: string) {
    const member = await this.prisma.db.conversationParticipant.findUnique({ where: { conversationId_userId: { conversationId: id, userId } } });
    if (!member) throw notFound('CONVERSATION_NOT_FOUND');
    const others = await this.prisma.db.conversationParticipant.findMany({ where: { conversationId: id, userId: { not: userId } }, select: { userId: true } });
    await this.safety.mayMessage(userId, others.map((o) => o.userId));
    const message = await this.prisma.db.message.create({ data: { conversationId: id, senderId: userId, body }, include: { sender: person } });
    await this.prisma.db.conversation.update({ where: { id }, data: { updatedAt: new Date() } });
    // Whoever has the thread open sees it at once; the others get a nudge for their inbox.
    this.hub.publish(`conv:${id}`, 'dm.new', message);
    const nudge = { conversationId: id, from: message.sender.profile?.displayName ?? null, preview: body.slice(0, 140) };
    for (const o of others) this.hub.toUser(o.userId, 'dm.notify', nudge);
    return message;
  }

  /**
   * Starts a video call from a conversation. Its participants join as co-hosts; anyone else who
   * gets the link waits until one of them lets them in. The thread gets a call card.
   */
  async call(id: string, userId: string) {
    const conv = await this.prisma.db.conversation.findUnique({ where: { id }, include: { participants: { select: { userId: true } } } });
    if (!conv || !conv.participants.some((p) => p.userId === userId)) throw notFound('CONVERSATION_NOT_FOUND');
    const meeting = await this.meetings.create(
      userId,
      { title: conv.subject, waitingRoom: true, allowGuests: false },
      { cohostIds: conv.participants.map((p) => p.userId).filter((p) => p !== userId) },
    );
    await this.send(id, userId, `[[call:${meeting.code}]]`);
    return { code: meeting.code };
  }

  notifications(userId: string) {
    return this.prisma.db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async markRead(userId: string, id?: string) {
    await this.prisma.db.notification.updateMany({
      where: { userId, readAt: null, ...(id ? { id } : {}) },
      data: { readAt: new Date() },
    });
    return { status: 'ok' };
  }

  /** The shared search behind the command palette. Only public, published records. */
  /** `freeOnly` leaves out whatever is sold: the phone apps' web view offers nothing to buy. */
  async search(q: string, freeOnly = false) {
    const term = q.trim();
    if (term.length < 2) return { videos: [], products: [], jobs: [], services: [], campaigns: [], apps: [] };
    const contains = { contains: term, mode: 'insensitive' as const };
    const [videos, products, jobs, services, campaigns, apps] = await Promise.all([
      this.prisma.db.video.findMany({
        where: { visibility: 'PUBLIC', status: 'VISIBLE', OR: this.videos.matching(term), ...(freeOnly ? { productId: null } : {}) }, orderBy: { views: 'desc' }, take: 6,
        select: { id: true, title: true, owner: { select: { profile: { select: { displayName: true } } } }, org: { select: { name: true } } },
      }),
      this.prisma.db.product.findMany({ where: { status: 'PUBLISHED', title: contains, ...(freeOnly ? { priceFromMinor: 0n } : {}) }, take: 5, select: { slug: true, title: true } }),
      this.prisma.db.job.findMany({ where: { status: 'OPEN', title: contains }, take: 5, select: { slug: true, title: true } }),
      this.prisma.db.serviceListing.findMany({ where: { status: 'PUBLISHED', title: contains }, take: 5, select: { slug: true, title: true } }),
      this.prisma.db.brandCampaign.findMany({ where: { status: 'ACTIVE', title: contains }, take: 5, select: { slug: true, title: true } }),
      this.prisma.db.appListing.findMany({ where: { status: 'PUBLISHED', name: contains, ...(freeOnly ? { pricing: 'FREE' as const } : {}) }, take: 5, select: { slug: true, name: true } }),
    ]);
    return {
      videos: videos.map((v) => ({ id: v.id, title: v.title, channel: v.org?.name ?? v.owner.profile?.displayName ?? '' })),
      products, jobs, services, campaigns, apps,
    };
  }
}

/** Advertising and affiliates. Paid placement never enters the organic ranking query. */
@Injectable()
export class GrowthService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly ledger: LedgerService,
  ) {}

  onModuleInit() {
    this.payments.register('ADVERTISING', { succeeded: (tx, p) => this.adFunded(tx, p) });
  }

  private async adFunded(tx: Tx, payment: Payment) {
    await tx.advertisement.update({ where: { id: payment.adId! }, data: { status: 'PENDING_REVIEW' } });
    await this.ledger.post(tx, {
      idempotencyKey: `ad:${payment.id}:funded`, kind: 'advertising', currency: payment.currency, refType: 'Advertisement', refId: payment.adId!,
      debit: [{ account: Accounts.clearing(payment.currency), amountMinor: payment.amountMinor }],
      credit: [{ account: Accounts.advertising(payment.currency), amountMinor: payment.amountMinor }],
    });
  }

  myAds(userId: string) {
    return this.prisma.db.advertisement.findMany({
      where: { createdById: userId },
      orderBy: { createdAt: 'desc' },
      include: { product: { select: { title: true, slug: true } } },
    });
  }

  async createAd(userId: string, body: z.infer<typeof adBody>) {
    // A budget worth a placement: a one-tiyin ad would otherwise hold a slot for ever.
    const least = AD_MIN_BUDGET[body.currency] ?? 0n;
    if (BigInt(body.budgetMinor) < least) throw badRequest('AD_BUDGET_TOO_SMALL', { minMinor: least.toString() });
    if (body.productId) {
      const p = await this.prisma.db.product.findUnique({ where: { id: body.productId }, include: { store: true } });
      if (!p || p.store.ownerId !== userId) throw notFound('PRODUCT_NOT_FOUND');
    }
    return this.prisma.db.advertisement.create({ data: { ...body, budgetMinor: BigInt(body.budgetMinor), createdById: userId } });
  }

  async fundAd(id: string, userId: string, idempotencyKey: string) {
    const ad = await this.prisma.db.advertisement.findUnique({ where: { id } });
    if (!ad || ad.createdById !== userId) throw notFound('AD_NOT_FOUND');
    if (ad.status !== 'DRAFT') throw conflict('AD_STATE');
    return this.payments.start({
      purpose: 'ADVERTISING', payerId: userId, amountMinor: ad.budgetMinor, currency: ad.currency,
      idempotencyKey: `ad:${id}:${idempotencyKey}`, description: `FAITH advertising: ${ad.title}`, adId: id,
    });
  }

  async adClick(id: string) {
    await this.prisma.db.advertisement.updateMany({ where: { id, status: 'ACTIVE' }, data: { clicks: { increment: 1 } } });
    return { status: 'ok' };
  }

  async createAffiliateLink(userId: string, productId: string) {
    const product = await this.prisma.db.product.findUnique({ where: { id: productId }, include: { store: true } });
    if (!product || product.status !== 'PUBLISHED') throw notFound('PRODUCT_NOT_FOUND');
    if (product.store.ownerId === userId) throw badRequest('CANNOT_AFFILIATE_OWN_PRODUCT');
    if (!product.affiliateBps) throw forbidden('AFFILIATE_PROGRAM_DISABLED');
    return this.prisma.db.affiliateLink.upsert({
      where: { ownerId_productId: { ownerId: userId, productId } },
      update: {},
      create: { ownerId: userId, productId, code: randomToken(8), commissionBps: product.affiliateBps },
    });
  }

  myAffiliateLinks(userId: string) {
    return this.prisma.db.affiliateLink.findMany({
      where: { ownerId: userId },
      include: { product: { select: { title: true, slug: true } }, _count: { select: { conversions: true } } },
    });
  }

  async affiliateClick(code: string) {
    await this.prisma.db.affiliateLink.updateMany({ where: { code, active: true }, data: { clicks: { increment: 1 } } });
    return { status: 'ok' };
  }
}

/** Opportunity Engine and Trust Engine. Both show their reasoning rather than a black-box score. */
@Injectable()
export class InsightService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Rule-based matching on data the person gave us. With recommendations consent off it returns
   * nothing. Each item carries the reason it appeared, in terms the person can check.
   */
  async opportunities(userId: string) {
    const profile = await this.prisma.db.userProfile.findUnique({ where: { userId } });
    if (!profile?.recommendationsConsent) return { consent: false, items: [] };

    const [candidate, freelancer, creator, onboarding] = await Promise.all([
      this.prisma.db.candidateProfile.findUnique({ where: { userId } }),
      this.prisma.db.freelancerProfile.findUnique({ where: { userId } }),
      this.prisma.db.creatorProfile.findUnique({ where: { userId } }),
      this.prisma.db.onboardingResponse.findMany({ where: { userId } }),
    ]);
    const skills = new Set([...(candidate?.skills ?? []), ...(freelancer?.skills ?? [])]);
    const answer = (persona: string, q: string) => onboarding.find((o) => o.persona === persona && o.question === q)?.answer;
    const platforms = new Set(((answer('create', 'platforms') as string[] | undefined) ?? []));
    const items: { kind: string; title: string; href: string; reason: string; matched: string[] }[] = [];

    if (skills.size) {
      const jobs = await this.prisma.db.job.findMany({
        where: { status: 'OPEN', skills: { hasSome: [...skills] } },
        take: 5,
        orderBy: { publishedAt: 'desc' },
        select: { slug: true, title: true, skills: true },
      });
      for (const j of jobs) {
        items.push({ kind: 'job', title: j.title, href: `/jobs/${j.slug}`, reason: 'skills_match', matched: j.skills.filter((s) => skills.has(s)) });
      }
    }
    if (platforms.size || creator) {
      const campaigns = await this.prisma.db.brandCampaign.findMany({
        where: { status: 'ACTIVE', submissionDeadline: { gt: new Date() }, ...(platforms.size ? { platforms: { hasSome: [...platforms] } } : {}) },
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: { slug: true, title: true, platforms: true },
      });
      for (const c of campaigns) {
        items.push({ kind: 'campaign', title: c.title, href: `/rewards/${c.slug}`, reason: 'platform_match', matched: c.platforms.filter((p) => platforms.has(p)) });
      }
    }
    return { consent: true, items };
  }

  /** Facts about a person's record, each one checkable, with no composite score. */
  async trust(username: string) {
    const p = await this.prisma.db.userProfile.findUnique({ where: { username } });
    if (!p) throw notFound('USER_NOT_FOUND');
    const id = p.userId;
    const [verifications, sales, purchases, reviewsGiven, reviewsReceived, disputes, violations] = await Promise.all([
      this.prisma.db.verificationRequest.findMany({ where: { userId: id, status: 'APPROVED' }, select: { kind: true, decidedAt: true } }),
      this.prisma.db.sellerOrder.count({ where: { store: { ownerId: id }, status: { in: ['PAID', 'PARTIALLY_REFUNDED'] } } }),
      this.prisma.db.order.count({ where: { buyerId: id, status: 'PAID' } }),
      this.prisma.db.customerReview.count({ where: { userId: id, status: 'VISIBLE' } }),
      this.prisma.db.customerReview.aggregate({ where: { product: { store: { ownerId: id } }, status: 'VISIBLE' }, _count: true, _avg: { rating: true } }),
      this.prisma.db.dispute.groupBy({ by: ['status'], where: { OR: [{ raisedById: id }, { project: { freelancerId: id } }] }, _count: true }),
      this.prisma.db.fraudSignal.count({ where: { creatorId: id, status: 'CONFIRMED' } }),
    ]);
    return {
      username, displayName: p.displayName, verifications, verifiedSales: sales, verifiedPurchases: purchases, reviewsGiven,
      reviewsReceived: reviewsReceived._count, averageRating: reviewsReceived._avg.rating,
      disputes: Object.fromEntries(disputes.map((d) => [d.status, d._count])),
      confirmedViolations: violations,
    };
  }

  async ticket(userId: string, subject: string, body: string) {
    return this.prisma.db.supportTicket.create({ data: { userId, subject, body } });
  }

  myTickets(userId: string) {
    return this.prisma.db.supportTicket.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }
}
