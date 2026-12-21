import { releaseHolds } from '@faith/automation';
import { BADGE_GRANT_HOURS } from '@faith/config';
import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Payment } from '@faith/database';
import type { cardBody } from '@faith/validators';
import type { z } from 'zod';
import { EntitlementsService } from '../auth/entitlements.service';
import { badRequest, conflict, notFound } from '../core/errors';
import { env } from '../core/env';
import { EventsService } from '../core/platform.services';
import { PrismaService, Tx } from '../core/prisma.service';
import { Accounts, LedgerService } from '../finance/ledger.service';
import { PaymentsService } from '../payments/payments.service';

const periodEnd = (from: Date, interval: 'MONTHLY' | 'YEARLY') => {
  const d = new Date(from);
  if (interval === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
};

@Injectable()
export class BillingService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly ledger: LedgerService,
    private readonly events: EventsService,
    private readonly entitlements: EntitlementsService,
  ) {}

  onModuleInit() {
    this.payments.register('SUBSCRIPTION', {
      succeeded: (tx, p) => this.activate(tx, p),
      failed: async (tx, p) => {
        await tx.subscription.updateMany({ where: { id: p.subscriptionId!, status: 'PENDING' }, data: { status: 'CANCELED', canceledAt: new Date() } });
      },
    });
  }

  plans() {
    return this.prisma.db.subscriptionPlan.findMany({
      where: { active: true },
      include: { features: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Whether this person has never had Pro: only they get the first-month offer. Asked of the database, never of the page. */
  private async isNewCustomer(userId: string) {
    return (await this.prisma.db.subscription.count({ where: { userId, currentPeriodStart: { not: null } } })) === 0;
  }

  /** The end of the person's paid time, when it is still ahead: a new period starts there. */
  private async paidUntil(userId: string, db: Tx | PrismaService['db'] = this.prisma.db) {
    const last = await db.subscription.findFirst({
      where: { userId, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } }, orderBy: { currentPeriodEnd: 'desc' }, select: { currentPeriodEnd: true },
    });
    return last?.currentPeriodEnd ?? null;
  }

  /**
   * What each period costs this person today, and what and when the next payment is. Computed
   * here from the plan and their history; a page only shows it. Null when Pro has no price.
   */
  async quote(userId: string) {
    const plan = await this.prisma.db.subscriptionPlan.findUnique({ where: { key: 'pro' } });
    if (!plan?.active || !plan.monthlyMinor) return null;
    const [fresh, until] = await Promise.all([this.isNewCustomer(userId), this.paidUntil(userId)]);
    const startsAt = until ?? new Date();
    const intro = fresh && !!plan.introMonthlyMinor && plan.introMonthlyMinor < plan.monthlyMinor;
    const offers: { interval: 'MONTHLY' | 'YEARLY'; intro: boolean; todayMinor: string; listMinor: string; nextMinor: string; nextAt: Date; offPct: number }[] = [{
      interval: 'MONTHLY', intro,
      todayMinor: (intro ? plan.introMonthlyMinor! : plan.monthlyMinor).toString(), listMinor: plan.monthlyMinor.toString(),
      nextMinor: plan.monthlyMinor.toString(), nextAt: periodEnd(startsAt, 'MONTHLY'), offPct: 0,
    }];
    if (plan.yearlyMinor) {
      const list = plan.monthlyMinor * 12n;
      offers.push({
        interval: 'YEARLY', intro: false,
        todayMinor: plan.yearlyMinor.toString(), listMinor: list.toString(), nextMinor: plan.yearlyMinor.toString(), nextAt: periodEnd(startsAt, 'YEARLY'),
        offPct: plan.yearlyMinor < list ? Number(((list - plan.yearlyMinor) * 100n + list / 2n) / list) : 0,
      });
    }
    return { currency: plan.currency, startsAt, offers };
  }

  async state(userId: string) {
    const [{ plan, subscription }, history, quote] = await Promise.all([
      this.entitlements.activePlan(userId),
      this.prisma.db.subscription.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 12,
        include: { plan: { select: { key: true, name: true } } },
      }),
      this.quote(userId),
    ]);
    // Nothing is charged by itself yet: the next payment is what renewing will cost, on the day the period ends.
    const next = subscription && !subscription.cancelAtPeriodEnd && subscription.currentPeriodEnd
      ? { amountMinor: (subscription.interval === 'YEARLY' ? plan?.yearlyMinor : plan?.monthlyMinor)?.toString() ?? null, currency: plan?.currency ?? subscription.currency, at: subscription.currentPeriodEnd }
      : null;
    return { plan, subscription, history, quote, next, payments: this.payments.status() };
  }

  // --- Linked cards ------------------------------------------------------------

  private static readonly MAX_CARDS = 5;
  private static readonly cardFields = { id: true, brand: true, last4: true, expMonth: true, expYear: true, holder: true, isDefault: true, createdAt: true } as const;

  cards(userId: string) {
    return this.prisma.db.paymentCard.findMany({
      where: { userId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }], select: BillingService.cardFields,
    });
  }

  /**
   * Links a card. Only the brand, the last four digits, the expiry and the name arrive here; the
   * same card linked twice stays one row. The first card becomes the default.
   */
  async addCard(userId: string, body: z.infer<typeof cardBody>) {
    return this.prisma.tx(async (tx) => {
      const same = await tx.paymentCard.findFirst({
        where: { userId, brand: body.brand, last4: body.last4, expMonth: body.expMonth, expYear: body.expYear },
        select: BillingService.cardFields,
      });
      if (same) return same;
      const count = await tx.paymentCard.count({ where: { userId } });
      if (count >= BillingService.MAX_CARDS) throw conflict('CARD_LIMIT_REACHED');
      return tx.paymentCard.create({
        data: { userId, brand: body.brand, last4: body.last4, expMonth: body.expMonth, expYear: body.expYear, holder: body.holder?.toUpperCase() || null, isDefault: count === 0 },
        select: BillingService.cardFields,
      });
    });
  }

  async makeDefault(userId: string, id: string) {
    return this.prisma.tx(async (tx) => {
      const card = await tx.paymentCard.findUnique({ where: { id } });
      if (!card || card.userId !== userId) throw notFound('CARD_NOT_FOUND');
      await tx.paymentCard.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      return tx.paymentCard.update({ where: { id }, data: { isDefault: true }, select: BillingService.cardFields });
    });
  }

  async removeCard(userId: string, id: string) {
    return this.prisma.tx(async (tx) => {
      const card = await tx.paymentCard.findUnique({ where: { id } });
      if (!card || card.userId !== userId) throw notFound('CARD_NOT_FOUND');
      await tx.paymentCard.delete({ where: { id } });
      if (card.isDefault) {
        const next = await tx.paymentCard.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
        if (next) await tx.paymentCard.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      return { removed: true };
    });
  }

  /** Prices are admin-configured. With no price set, upgrades stay closed rather than free. */
  async upgrade(userId: string, interval: 'MONTHLY' | 'YEARLY', key: string, badgeKind: string, cardId?: string) {
    const plan = await this.prisma.db.subscriptionPlan.findUnique({ where: { key: 'pro' } });
    if (!plan || !plan.active) throw notFound('PLAN_NOT_FOUND');
    const list = interval === 'MONTHLY' ? plan.monthlyMinor : plan.yearlyMinor;
    if (!list || list <= 0n) throw conflict('PLAN_PRICE_NOT_SET');
    // The first-month offer: once, for someone who never had Pro, whatever the page sent.
    const intro = interval === 'MONTHLY' && !!plan.introMonthlyMinor && plan.introMonthlyMinor > 0n && plan.introMonthlyMinor < list && await this.isNewCustomer(userId);
    const price = intro ? plan.introMonthlyMinor! : list;
    // Someone with Pro may pay for the next period ahead: it starts when the current one ends.

    const card = cardId ? await this.prisma.db.paymentCard.findUnique({ where: { id: cardId } }) : null;
    if (cardId && (!card || card.userId !== userId)) throw notFound('CARD_NOT_FOUND');

    const idempotencyKey = `subscription:${userId}:${key}`;
    const prior = await this.prisma.db.payment.findUnique({ where: { idempotencyKey } });
    if (prior) return this.payments.get(prior.id, userId);
    await this.payments.ensureReady();

    const sub = await this.prisma.db.subscription.create({
      data: { userId, planId: plan.id, interval, priceMinor: price, intro, currency: plan.currency, provider: this.payments.active().name, badgeKind },
    });
    const started = await this.payments.start({
      purpose: 'SUBSCRIPTION', payerId: userId, amountMinor: price, currency: plan.currency, idempotencyKey,
      description: `FAITH ${plan.name} (${interval.toLowerCase()})`, subscriptionId: sub.id,
    });
    // With a linked card in the simulator, Pro turns on at once: the card is only linked, nothing
    // is charged to it. A live partner will charge the card's token here instead.
    if (card && started.status === 'PENDING' && started.provider === 'mock' && env.ALLOW_MOCK_PAYMENTS) {
      return this.payments.simulate(started.paymentId, userId, 'success');
    }
    return started;
  }

  private async activate(tx: Tx, payment: Payment) {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { id: payment.subscriptionId! } });
    // Paid ahead: the new period follows the one already running, so no day is lost.
    const start = (await this.paidUntil(sub.userId, tx)) ?? new Date();
    await tx.subscription.update({
      where: { id: sub.id },
      data: { status: 'ACTIVE', currentPeriodStart: start, currentPeriodEnd: periodEnd(start, sub.interval), cancelAtPeriodEnd: false },
    });
    await this.ledger.post(tx, {
      idempotencyKey: `subscription:${payment.id}:paid`, kind: 'subscription', currency: payment.currency,
      refType: 'Subscription', refId: sub.id,
      debit: [{ account: Accounts.clearing(payment.currency), amountMinor: payment.amountMinor }],
      credit: [{ account: Accounts.subscriptions(payment.currency), amountMinor: payment.amountMinor }],
    });
    // What went off sale when Pro ended is on sale again from this moment.
    await releaseHolds(tx, sub.userId);
    const plan = await tx.subscriptionPlan.findUniqueOrThrow({ where: { id: sub.planId } });
    if (sub.badgeKind) await this.requestBadge(tx, sub.userId, sub.badgeKind);
    await this.events.emit(tx, 'subscription.activated', { subscriptionId: sub.id, userId: sub.userId, planKey: plan.key });
  }

  /**
   * Unlocks the role the subscriber chose and starts the clock on its verified badge. A badge
   * already verified for the same role stays verified; a founder badge is never replaced.
   */
  private async requestBadge(tx: Tx, userId: string, kind: string) {
    const role = await tx.role.findUnique({ where: { key: kind } });
    if (role) {
      await tx.userRole.upsert({ where: { userId_roleId: { userId, roleId: role.id } }, update: {}, create: { userId, roleId: role.id } });
    }
    const current = await tx.verifiedBadge.findUnique({ where: { userId } });
    if (current?.kind === 'founder') return;
    if (current?.status === 'VERIFIED' && current.kind === kind) return;
    const grantAt = new Date(Date.now() + BADGE_GRANT_HOURS * 3_600_000);
    await tx.verifiedBadge.upsert({
      where: { userId },
      update: { kind, status: 'PENDING', requestedAt: new Date(), grantAt, verifiedAt: null, decidedById: null, note: null },
      create: { userId, kind, grantAt },
    });
  }

  /** Access continues to the end of the paid period, then the worker expires it. */
  async cancel(userId: string) {
    const { count } = await this.prisma.db.subscription.updateMany({
      where: { userId, status: 'ACTIVE', cancelAtPeriodEnd: false },
      data: { cancelAtPeriodEnd: true, canceledAt: new Date() },
    });
    if (count === 0) throw badRequest('NO_ACTIVE_SUBSCRIPTION');
    return { status: 'cancel_at_period_end' };
  }

  async resume(userId: string) {
    const { count } = await this.prisma.db.subscription.updateMany({
      where: { userId, status: 'ACTIVE', cancelAtPeriodEnd: true },
      data: { cancelAtPeriodEnd: false, canceledAt: null },
    });
    if (count === 0) throw badRequest('NO_ACTIVE_SUBSCRIPTION');
    return { status: 'active' };
  }
}
