/**
 * How a campus joins FAITH: it applies, FAITH checks its documents, it pays the joining fee, its
 * private link opens with the admin app to download, and within a day FAITH hands over the logins.
 */
import { Injectable, OnModuleInit } from '@nestjs/common';
import { CAMPUS_LOGIN_HOURS, CAMPUS_ORG_TYPES, FOUNDER_ROLE, ORG_TYPES, SETTING_KEYS } from '@faith/config';
import type { Payment } from '@faith/database';
import type { campusPricesBody } from '@faith/validators';
import type { z } from 'zod';
import { randomToken } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { AuditService, SettingsService } from '../core/platform.services';
import { PrismaService, Tx } from '../core/prisma.service';
import { Accounts, LedgerService } from '../finance/ledger.service';
import { PaymentsService } from '../payments/payments.service';

type Prices = { currency: string; prices: Partial<Record<string, string | null>> };
const NO_PRICES: Prices = { currency: 'UZS', prices: {} };

/** What this kind of organization pays to join, or null when the founder set no price for it. */
export async function campusFee(settings: SettingsService, type: string) {
  const p = await settings.get<Prices>(SETTING_KEYS.campusPrices, NO_PRICES);
  const minor = BigInt(p.prices[type] ?? '0');
  return minor > 0n ? { amountMinor: minor, currency: p.currency } : null;
}

@Injectable()
export class CampusAccessService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly ledger: LedgerService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.payments.register('CAMPUS_ACCESS', { succeeded: (tx, p) => this.paid(tx, p) });
  }

  private async managed(orgId: string, userId: string) {
    const org = await this.prisma.db.organization.findUnique({ where: { id: orgId }, include: { members: { where: { userId }, select: { role: true } } } });
    if (!org) throw notFound('ORGANIZATION_NOT_FOUND');
    const role = org.members[0]?.role;
    if (role !== 'OWNER' && role !== 'ADMIN') {
      if (await this.prisma.db.userRole.count({ where: { userId, role: { key: FOUNDER_ROLE } } })) return org;
      throw role ? forbidden('ORG_ROLE_REQUIRED') : notFound('ORGANIZATION_NOT_FOUND');
    }
    return org;
  }

  /** Where the organization stands on its way in: the fee, the payment, the link, the logins. */
  async state(orgId: string, userId: string) {
    const org = await this.managed(orgId, userId);
    const [fee, open] = await Promise.all([
      campusFee(this.settings, org.type),
      this.prisma.db.payment.findFirst({
        where: { orgId, purpose: 'CAMPUS_ACCESS', status: 'PENDING', payerId: userId }, orderBy: { createdAt: 'desc' },
        select: { id: true, provider: true, receipt: { select: { status: true, reason: true } } },
      }),
    ]);
    return {
      status: org.status, campus: (CAMPUS_ORG_TYPES as readonly string[]).includes(org.type),
      fee, paidAt: org.accessPaidAt, token: org.accessToken, dueAt: org.loginsDueAt, issuedAt: org.loginsIssuedAt,
      payment: open ? { href: `/checkout/${open.provider === 'mock' ? 'simulator' : 'receipt'}/${open.id}`, receipt: open.receipt } : null,
    };
  }

  async checkout(orgId: string, userId: string, key: string) {
    const org = await this.managed(orgId, userId);
    if (org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    if (org.accessPaidAt) throw conflict('ALREADY_PAID');
    const fee = await campusFee(this.settings, org.type);
    if (!fee) throw conflict('CAMPUS_PRICE_NOT_SET');
    return this.payments.start({
      purpose: 'CAMPUS_ACCESS', payerId: userId, amountMinor: fee.amountMinor, currency: fee.currency, orgId,
      idempotencyKey: `campus:${orgId}:${key}`, description: `FAITH ${org.name}`,
    });
  }

  /** Paid (or let in by the founder): the private link opens and the day for the logins starts. */
  private async open(tx: Tx, orgId: string) {
    const now = new Date();
    const org = await tx.organization.update({
      where: { id: orgId },
      data: { accessPaidAt: now, accessToken: randomToken(24), loginsDueAt: new Date(now.getTime() + CAMPUS_LOGIN_HOURS * 3_600_000) },
      include: { members: { where: { role: { in: ['OWNER', 'ADMIN'] } }, select: { userId: true } } },
    });
    const founders = await tx.userRole.findMany({ where: { role: { key: FOUNDER_ROLE }, user: { status: 'ACTIVE' } }, select: { userId: true } });
    const data = [
      ...org.members.map((m) => ({ userId: m.userId, kind: 'campus.access_open', params: { name: org.name }, href: `/access/${org.accessToken}` })),
      ...founders.map((f) => ({ userId: f.userId, kind: 'campus.logins_due', params: { name: org.name }, href: '/admin/campuses' })),
    ];
    if (data.length) await tx.notification.createMany({ data });
    return org;
  }

  private async paid(tx: Tx, payment: Payment) {
    await this.ledger.post(tx, {
      idempotencyKey: `campus:${payment.id}:paid`, kind: 'campus_access', currency: payment.currency, refType: 'Organization', refId: payment.orgId ?? payment.id,
      debit: [{ account: Accounts.clearing(payment.currency), amountMinor: payment.amountMinor }],
      credit: [{ account: Accounts.subscriptions(payment.currency), amountMinor: payment.amountMinor }],
    });
    if (!payment.orgId) return;
    const org = await tx.organization.findUniqueOrThrow({ where: { id: payment.orgId }, select: { accessPaidAt: true } });
    if (!org.accessPaidAt) await this.open(tx, payment.orgId);
  }

  /** The private page: whose it is and where the logins stand. Nothing about the people or money. */
  async link(token: string) {
    const org = await this.prisma.db.organization.findUnique({
      where: { accessToken: token }, select: { name: true, type: true, logoKey: true, status: true, accessPaidAt: true, loginsDueAt: true, loginsIssuedAt: true },
    });
    if (!org || org.status !== 'VERIFIED' || !org.accessPaidAt) throw notFound('LINK_NOT_FOUND');
    return { name: org.name, type: org.type, logoKey: org.logoKey, dueAt: org.loginsDueAt, issuedAt: org.loginsIssuedAt };
  }

  // --- The founder's side ---------------------------------------------------------------------

  async queue() {
    const [rows, prices] = await Promise.all([
      this.prisma.db.organization.findMany({
        orderBy: [{ loginsIssuedAt: { sort: 'asc', nulls: 'first' } }, { loginsDueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 200,
        select: {
          id: true, name: true, slug: true, type: true, status: true, city: true, phone: true, email: true, createdAt: true,
          accessPaidAt: true, accessToken: true, loginsDueAt: true, loginsIssuedAt: true, _count: { select: { members: true } },
          members: { where: { role: 'OWNER' }, take: 1, select: { user: { select: { email: true, profile: { select: { displayName: true } } } } } },
        },
      }),
      this.settings.get<Prices>(SETTING_KEYS.campusPrices, NO_PRICES),
    ]);
    return { prices, items: rows.map(({ members, ...o }) => ({ ...o, owner: members[0] ? { email: members[0].user.email, name: members[0].user.profile?.displayName ?? '' } : null })) };
  }

  async setPrices(actorId: string, body: z.infer<typeof campusPricesBody>) {
    const before = await this.settings.get<Prices>(SETTING_KEYS.campusPrices, NO_PRICES);
    const prices = Object.fromEntries(ORG_TYPES.map((t) => [t, body.prices[t] && body.prices[t] !== '0' ? body.prices[t] : null]));
    const value = { currency: body.currency, prices };
    await this.settings.set(SETTING_KEYS.campusPrices, value, actorId);
    await this.audit.record({ actor: { id: actorId }, action: 'campus.prices_changed', resourceType: 'PlatformSetting', resourceId: SETTING_KEYS.campusPrices, metadata: { before, after: value } });
    return value;
  }

  /** The founder lets an organization in without the fee, or after being paid another way. */
  async grant(actorId: string, orgId: string) {
    const org = await this.prisma.db.organization.findUnique({ where: { id: orgId } });
    if (!org) throw notFound('ORGANIZATION_NOT_FOUND');
    if (org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    if (org.accessPaidAt) throw badRequest('ALREADY_PAID');
    const opened = await this.prisma.tx((tx) => this.open(tx, orgId));
    await this.audit.record({ actor: { id: actorId }, action: 'campus.access_granted', resourceType: 'Organization', resourceId: orgId });
    return { token: opened.accessToken };
  }
}
