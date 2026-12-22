import { Injectable } from '@nestjs/common';
import { forbidden, notFound, unauthorized } from '../core/errors';
import { PrismaService, type Tx } from '../core/prisma.service';

/**
 * A paid community (sold as a product, or given with a plan) counts a member only while what got
 * them in still holds: an active, unexpired purchase, or the plan. A refund or the end of Pro
 * closes it. Its owner and moderators are not members by payment.
 */
export async function paidUp(db: PrismaService['db'] | Tx, c: { productId: string | null; grantPlanKey: string | null }, userId: string) {
  if (!c.productId && !c.grantPlanKey) return true;
  const now = new Date();
  if (c.productId && await db.digitalEntitlement.count({ where: { userId, productId: c.productId, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } })) return true;
  return !!c.grantPlanKey && (await db.subscription.count({ where: { userId, status: 'ACTIVE', currentPeriodEnd: { gt: now }, plan: { key: c.grantPlanKey } } })) > 0;
}

export type CommunityAccess = {
  community: { id: string; slug: string; name: string; visibility: 'PUBLIC' | 'PRIVATE'; ownerId: string };
  /** Active members (owner and moderators included). */
  member: boolean;
  moderator: boolean;
  banned: boolean;
  /** Reading: anyone signed in for a public community, members for a private one; never the banned. */
  canRead: boolean;
};

/**
 * Who may read, write and moderate in a community's live spaces and broadcasts. Every route and
 * every live subscription asks here, so the rules live in one place and on the server only.
 */
@Injectable()
export class LiveAccess {
  constructor(private readonly prisma: PrismaService) {}

  async community(communityId: string, userId: string | null | undefined): Promise<CommunityAccess | null> {
    const c = await this.prisma.db.community.findUnique({
      where: { id: communityId },
      select: { id: true, slug: true, name: true, visibility: true, ownerId: true, productId: true, grantPlanKey: true },
    });
    if (!c) return null;
    const m = userId
      ? await this.prisma.db.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } }, select: { role: true, status: true } })
      : null;
    const member = m?.status === 'ACTIVE' && (m.role !== 'MEMBER' || await paidUp(this.prisma.db, c, userId!));
    const banned = m?.status === 'BANNED';
    return {
      community: { id: c.id, slug: c.slug, name: c.name, visibility: c.visibility, ownerId: c.ownerId },
      member,
      moderator: member && m!.role !== 'MEMBER',
      banned,
      canRead: !!userId && !banned && (c.visibility === 'PUBLIC' || member),
    };
  }

  /** Throws unless the person may read; returns what they may do. */
  async readable(communityId: string, userId: string) {
    const a = await this.community(communityId, userId);
    if (!a) throw notFound('COMMUNITY_NOT_FOUND');
    if (a.banned) throw forbidden('BANNED_FROM_COMMUNITY');
    if (!a.canRead) throw forbidden('COMMUNITY_MEMBER_REQUIRED');
    return a;
  }

  async writable(communityId: string, userId: string) {
    const a = await this.readable(communityId, userId);
    if (!a.member) throw forbidden('COMMUNITY_MEMBER_REQUIRED');
    return a;
  }

  async moderating(communityId: string, userId: string) {
    const a = await this.readable(communityId, userId);
    if (!a.moderator) throw forbidden('COMMUNITY_MODERATOR_REQUIRED');
    return a;
  }

  async channel(channelId: string) {
    const ch = await this.prisma.db.communityChannel.findUnique({ where: { id: channelId } });
    if (!ch) throw notFound('CHANNEL_NOT_FOUND');
    return ch;
  }

  /**
   * A broadcast in a private (VIP) community is for its members; any other broadcast is open to
   * everyone, signed in or not. Its host can always watch.
   */
  async watch(streamId: string, userId: string | null | undefined) {
    const s = await this.prisma.db.liveStream.findUnique({
      where: { id: streamId },
      include: { community: { select: { id: true, slug: true, name: true, visibility: true, product: { select: { slug: true } } } } },
    });
    if (!s) throw notFound('STREAM_NOT_FOUND');
    const host = !!userId && s.hostId === userId;
    let moderator = host;
    let allowed = true;
    if (s.community) {
      const a = await this.community(s.community.id, userId);
      moderator ||= !!a?.moderator;
      if (a?.banned) allowed = host;
      else if (s.community.visibility === 'PRIVATE') allowed = host || !!a?.member;
    }
    return { stream: s, host, moderator, allowed };
  }

  async watchable(streamId: string, userId: string | null | undefined) {
    const w = await this.watch(streamId, userId);
    if (!w.allowed) throw userId ? forbidden('STREAM_MEMBERS_ONLY') : unauthorized();
    return w;
  }
}
