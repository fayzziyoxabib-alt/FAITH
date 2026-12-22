import { Injectable } from '@nestjs/common';
import { SETTING_KEYS } from '@faith/config';
import type { PaymentPurpose } from '@faith/database';
import type { cryptoWalletBody, directPayBody, receiptBody, transferAccountBody } from '@faith/validators';
import type { z } from 'zod';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { cryptoOptions, toUsdCents, tonUsdPrice } from '../payments/crypto';
import { PaymentsService } from '../payments/payments.service';
import { SellerService } from './seller.service';

/** Receipts are photos or PDFs of a bank or Click/Payme transfer. */
const RECEIPT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

const masked = (v: string | null) => (v ? `${v.slice(0, 4)} •••• •••• ${v.slice(-4)}` : null);

/** What a transfer to FAITH may pay for, besides an order. */
type FaithLinks = {
  id: string; purpose: PaymentPurpose; installationId: string | null;
  subscription?: { interval: string; plan: { name: string } } | null;
  ad?: { title: string } | null;
  campaign?: { id: string; title: string } | null;
  org?: { id: string; name: string } | null;
};
const faithLinks = {
  subscription: { select: { interval: true, plan: { select: { name: true } } } },
  ad: { select: { title: true } },
  campaign: { select: { id: true, title: true } },
  org: { select: { id: true, name: true } },
} as const;
const PREFIX: Record<PaymentPurpose, string> = { ORDER: 'ORD', SUBSCRIPTION: 'PRO', ADVERTISING: 'AD', CAMPAIGN_FUNDING: 'BRAND', APP_PURCHASE: 'APP', CAMPUS_ACCESS: 'CAMPUS' };

/**
 * How a transfer to FAITH that is not an order is named, to the payer who writes the reference in
 * the transfer and to the staff who match it, and where the payer lands once it is confirmed.
 */
function faithSubject(p: FaithLinks, app?: { name: string; slug: string } | null) {
  const reference = `${PREFIX[p.purpose]}-${p.id.slice(-8).toUpperCase()}`;
  if (p.ad) return { reference, title: p.ad.title, next: '/app/seller/growth' };
  if (p.campaign) return { reference, title: p.campaign.title, next: `/app/brand/campaigns/${p.campaign.id}` };
  if (p.org) return { reference, title: p.org.name, next: `/app/campus/org/${p.org.id}` };
  if (app) return { reference, title: app.name, next: `/apps/${app.slug}` };
  const s = p.subscription;
  return { reference, title: `FAITH ${s?.plan.name ?? 'Pro'} · ${s?.interval === 'YEARLY' ? '12' : '1'}`, next: '/app/billing' };
}

/**
 * Direct payments: the buyer pays the seller's own card or company account, uploads the receipt,
 * and the seller confirms it. Confirming settles the order through the normal payment path, so
 * course access and VIP community membership open on their own, with nobody adding people by hand.
 */
@Injectable()
export class DirectPayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly seller: SellerService,
    private readonly audit: AuditService,
  ) {}

  // --- Seller settings ----------------------------------------------------------

  async account(storeId: string, userId: string) {
    await this.seller.ownedStore(storeId, userId);
    return (await this.prisma.db.directPayAccount.findUnique({ where: { storeId } })) ?? { storeId, enabled: false };
  }

  async saveAccount(storeId: string, userId: string, body: z.infer<typeof directPayBody>) {
    await this.seller.ownedStore(storeId, userId);
    const saved = await this.prisma.db.directPayAccount.upsert({ where: { storeId }, update: body, create: { ...body, storeId } });
    await this.audit.record({
      actor: { id: userId }, action: 'store.direct_pay_saved', resourceType: 'Store', resourceId: storeId,
      metadata: { enabled: body.enabled, card: masked(body.cardNumber ?? null), account: body.accountNumber ? `…${body.accountNumber.slice(-4)}` : null },
    });
    return saved;
  }

  // --- FAITH's own card ---------------------------------------------------------------

  async transferAccount() {
    const row = await this.prisma.db.platformSetting.findUnique({ where: { key: SETTING_KEYS.transferAccount } });
    return (row?.value as Record<string, unknown> | null) ?? { enabled: false };
  }

  async saveTransferAccount(actorId: string, body: z.infer<typeof transferAccountBody>) {
    const { confirm: _confirm, ...value } = body;
    await this.prisma.db.platformSetting.upsert({
      where: { key: SETTING_KEYS.transferAccount },
      update: { value, updatedById: actorId },
      create: { key: SETTING_KEYS.transferAccount, value, updatedById: actorId },
    });
    await this.audit.record({
      actor: { id: actorId }, action: 'payments.transfer_account_saved', resourceType: 'PlatformSetting', resourceId: SETTING_KEYS.transferAccount,
      metadata: { enabled: value.enabled, card: masked(value.cardNumber) },
    });
    return value;
  }

  // --- FAITH's own crypto wallet ----------------------------------------------------------

  async cryptoWallet() {
    const row = await this.prisma.db.platformSetting.findUnique({ where: { key: SETTING_KEYS.cryptoWallet } });
    return (row?.value as Record<string, unknown> | null) ?? { enabled: false, network: 'TON' };
  }

  async saveCryptoWallet(actorId: string, body: z.infer<typeof cryptoWalletBody>) {
    const { confirm: _confirm, ...rest } = body;
    const value = { ...rest, network: 'TON' as const };
    await this.prisma.db.platformSetting.upsert({
      where: { key: SETTING_KEYS.cryptoWallet },
      update: { value, updatedById: actorId },
      create: { key: SETTING_KEYS.cryptoWallet, value, updatedById: actorId },
    });
    await this.audit.record({
      actor: { id: actorId }, action: 'payments.crypto_wallet_saved', resourceType: 'PlatformSetting', resourceId: SETTING_KEYS.cryptoWallet,
      metadata: { enabled: value.enabled, address: value.address, usdt: value.usdt, ton: value.ton },
    });
    return value;
  }

  /**
   * What to send FAITH's wallet for a payment, in USD₮ and in TON, or null when there is nothing to
   * offer: no wallet, or no rate to convert the amount with. The payment's reference goes in the
   * transfer's comment, so staff can find it in the wallet.
   */
  private async cryptoOffer(amountMinor: bigint, currency: string, reference: string) {
    const wallet = await this.payments.cryptoWallet();
    if (!wallet) return null;
    const usd = currency === 'USD' ? null : await this.prisma.db.exchangeRate.findUnique({ where: { currency: 'USD' } });
    const cents = toUsdCents(amountMinor, currency, usd?.uzsPerUnitMicro ?? null);
    const options = cryptoOptions(wallet, cents, wallet.ton ? await tonUsdPrice() : null, reference);
    if (!options.length) return null;
    return { network: 'TON' as const, address: wallet.address, memo: reference, options, explorer: `https://tonviewer.com/${wallet.address}`, note: wallet.note ?? null };
  }

  // --- Buyer ----------------------------------------------------------------------

  private async ownPayment(paymentId: string, userId: string) {
    const p = await this.prisma.db.payment.findUnique({
      where: { id: paymentId },
      include: {
        receipt: true,
        ...faithLinks,
        order: {
          include: {
            items: { select: { title: true, product: { select: { course: { select: { slug: true } }, community: { select: { slug: true } }, video: { select: { id: true } } } } } },
            sellerOrders: { include: { store: { include: { directPay: true, owner: { select: { status: true } } } } } },
          },
        },
      },
    });
    if (!p || p.payerId !== userId || (p.provider !== 'receipt' && p.provider !== 'transfer')) throw notFound('PAYMENT_NOT_FOUND');
    if (p.provider === 'receipt') {
      const store = p.order?.sellerOrders[0]?.store;
      if (!p.order || !store) throw notFound('PAYMENT_NOT_FOUND');
      return { p, order: p.order, store, subject: null };
    }
    if (p.order) return { p, order: p.order, store: null, subject: null };
    const app = await this.appsOf([p.installationId]).then((m) => m.get(p.installationId ?? ''));
    if (!p.subscription && !p.ad && !p.campaign && !p.org && !app) throw notFound('PAYMENT_NOT_FOUND');
    return { p, order: null, store: null, subject: faithSubject(p, app) };
  }

  /** The apps that paid installations belong to, by installation. */
  private async appsOf(installationIds: (string | null)[]) {
    const ids = installationIds.filter((id): id is string => !!id);
    if (!ids.length) return new Map<string, { name: string; slug: string }>();
    const rows = await this.prisma.db.appInstallation.findMany({ where: { id: { in: ids } }, select: { id: true, app: { select: { name: true, slug: true } } } });
    return new Map(rows.map((r) => [r.id, r.app]));
  }

  /** What the payer needs: the amount, where to send it, and how their receipt is doing. */
  async payerView(paymentId: string, userId: string) {
    const { p, order, store, subject } = await this.ownPayment(paymentId, userId);
    const first = order?.items[0]?.product;
    const reference = order?.number ?? subject?.reference ?? '';
    const titles = order ? order.items.map((i) => i.title) : subject ? [subject.title] : [];
    let payTo: Record<string, string | null> | null = null;
    // A suspended or removed seller is not shown as somewhere to send money.
    if (store?.directPay && store.owner.status === 'ACTIVE') {
      const d = store.directPay;
      payTo = { cardNumber: d.cardNumber, cardHolder: d.cardHolder, legalName: d.legalName, tin: d.tin, bankName: d.bankName, accountNumber: d.accountNumber, mfo: d.mfo, note: d.note };
    } else if (!store) {
      const t = await this.payments.transferAccount();
      if (t) payTo = { cardNumber: t.cardNumber, cardHolder: t.cardHolder, legalName: null, tin: null, bankName: t.bankName ?? null, accountNumber: null, mfo: null, note: t.note ?? null };
    }
    // Only FAITH takes crypto: a seller is paid on their own card.
    const crypto = !store && p.status === 'PENDING' ? await this.cryptoOffer(p.amountMinor, p.currency, reference) : null;
    return {
      paymentId: p.id, status: p.status, amountMinor: p.amountMinor, currency: p.currency,
      /** `faith`: the money goes to FAITH and its staff confirm it; `store`: to the seller, who confirms it. */
      to: store ? 'store' : 'faith',
      purpose: p.purpose,
      order: { id: order?.id ?? '', number: reference, titles },
      store: store ? { name: store.name, slug: store.slug } : { name: 'FAITH', slug: '' },
      payTo,
      /** FAITH's TON wallet and what to send it, when FAITH takes crypto for this payment. */
      crypto,
      receipt: p.receipt ? { status: p.receipt.status, reason: p.receipt.reason, submittedAt: p.receipt.submittedAt, id: p.receipt.id, method: p.receipt.method } : null,
      /** Where the payer lands once access is open. */
      next: !order ? subject?.next ?? '/app/billing'
        : first?.course ? `/courses/${first.course.slug}` : first?.community ? `/communities/${first.community.slug}` : first?.video ? `/videos/${first.video.id}` : `/app/orders/${order.id}`,
    };
  }

  async submitReceipt(paymentId: string, userId: string, body: z.infer<typeof receiptBody>) {
    const { p, order, store, subject } = await this.ownPayment(paymentId, userId);
    if (p.status !== 'PENDING') throw conflict('PAYMENT_ALREADY_SETTLED');
    if (p.receipt?.status === 'SUBMITTED') throw conflict('RECEIPT_ALREADY_SUBMITTED');
    const upload = await this.prisma.db.upload.findUnique({ where: { id: body.uploadId } });
    if (!upload || upload.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
    if (!RECEIPT_TYPES.has(upload.mime) || !upload.storageKey.startsWith('private/')) throw badRequest('UNSUPPORTED_FILE_TYPE');
    const reference = order?.number ?? subject?.reference ?? '';
    // A crypto receipt keeps what the payer was asked to send, so staff know what to look for.
    let quote: string | null = null;
    if (body.method === 'crypto') {
      const option = store ? undefined : (await this.cryptoOffer(p.amountMinor, p.currency, reference))?.options.find((o) => o.asset === body.asset);
      if (!option) throw conflict('CRYPTO_UNAVAILABLE');
      quote = `${option.amount} ${option.asset}`;
    }

    await this.prisma.tx(async (tx) => {
      const data = {
        fileKey: upload.storageKey, fileMime: upload.mime, note: body.note || null, method: body.method, quote,
        status: 'SUBMITTED' as const, reason: null, submittedAt: new Date(), decidedById: null, decidedAt: null,
      };
      await tx.paymentReceipt.upsert({
        where: { paymentId: p.id },
        update: data,
        create: { ...data, paymentId: p.id, storeId: store?.id ?? null, payerId: userId },
      });
      const params = { number: reference, amountMinor: p.amountMinor.toString(), currency: p.currency };
      if (store) {
        await tx.notification.create({ data: { userId: store.ownerId, kind: 'receipt.submitted', href: '/app/seller/orders', params } });
      } else {
        // Everyone who may confirm transfers to FAITH hears about it.
        const staff = await tx.userRole.findMany({
          where: { role: { permissions: { some: { permission: { key: 'admin.payments.confirm' } } } }, user: { status: 'ACTIVE' } },
          select: { userId: true }, distinct: ['userId'], take: 50,
        });
        if (staff.length) await tx.notification.createMany({ data: staff.map((s) => ({ userId: s.userId, kind: 'receipt.submitted', href: '/admin/payments', params })) });
      }
    });
    return this.payerView(paymentId, userId);
  }

  // --- FAITH staff: transfers to FAITH's card ---------------------------------------------

  async platformReceipts(status?: 'SUBMITTED' | 'APPROVED' | 'REJECTED') {
    const rows = await this.prisma.db.paymentReceipt.findMany({
      where: { storeId: null, ...(status ? { status } : {}) },
      orderBy: [{ status: 'asc' }, { submittedAt: 'desc' }],
      take: 200,
      include: {
        payer: { select: { email: true, profile: { select: { displayName: true, username: true } } } },
        payment: {
          select: {
            id: true, amountMinor: true, currency: true, status: true, purpose: true, createdAt: true, installationId: true,
            order: { select: { number: true, items: { select: { title: true } } } },
            ...faithLinks,
          },
        },
      },
    });
    const apps = await this.appsOf(rows.map((r) => r.payment.installationId));
    return rows.map((r) => {
      const subject = faithSubject(r.payment, apps.get(r.payment.installationId ?? ''));
      return {
        id: r.id, status: r.status, reason: r.reason, note: r.note, submittedAt: r.submittedAt, decidedAt: r.decidedAt, fileMime: r.fileMime,
        method: r.method, quote: r.quote,
        payer: { email: r.payer.email, ...r.payer.profile }, amountMinor: r.payment.amountMinor, currency: r.payment.currency,
        paymentStatus: r.payment.status, purpose: r.payment.purpose,
        reference: r.payment.order?.number ?? subject.reference,
        titles: r.payment.order?.items.map((i) => i.title) ?? [subject.title],
      };
    });
  }

  async platformReceiptFile(receiptId: string) {
    const r = await this.prisma.db.paymentReceipt.findUnique({ where: { id: receiptId } });
    if (!r || r.storeId !== null) throw notFound('RECEIPT_NOT_FOUND');
    return { key: r.fileKey, mime: r.fileMime };
  }

  // --- Seller review ----------------------------------------------------------------

  async storeReceipts(storeId: string, userId: string) {
    await this.seller.ownedStore(storeId, userId);
    const rows = await this.prisma.db.paymentReceipt.findMany({
      where: { storeId },
      orderBy: { submittedAt: 'desc' },
      take: 100,
      include: {
        payer: { select: { profile: { select: { displayName: true, username: true } } } },
        payment: { select: { amountMinor: true, currency: true, status: true, order: { select: { number: true, items: { select: { title: true } } } } } },
      },
    });
    return rows.map((r) => ({
      id: r.id, status: r.status, reason: r.reason, note: r.note, submittedAt: r.submittedAt, decidedAt: r.decidedAt, fileMime: r.fileMime,
      buyer: r.payer.profile, amountMinor: r.payment.amountMinor, currency: r.payment.currency, paymentStatus: r.payment.status,
      orderNumber: r.payment.order?.number ?? null, titles: r.payment.order?.items.map((i) => i.title) ?? [],
    }));
  }

  /** The receipt file, for its seller and for the buyer who sent it. */
  async receiptFile(receiptId: string, userId: string) {
    const r = await this.prisma.db.paymentReceipt.findUnique({ where: { id: receiptId } });
    if (!r) throw notFound('RECEIPT_NOT_FOUND');
    if (r.payerId !== userId) {
      if (!r.storeId) throw notFound('RECEIPT_NOT_FOUND');
      await this.seller.ownedStore(r.storeId, userId).catch(() => { throw notFound('RECEIPT_NOT_FOUND'); });
    }
    return { key: r.fileKey, mime: r.fileMime };
  }

  /**
   * The seller's answer. Approving settles the order in the same transaction: the buyer gets the
   * course or the VIP community at once. Rejecting keeps the order open, so the buyer can send a
   * clearer receipt.
   */
  async decide(receiptId: string, userId: string, approve: boolean, reason?: string, asStaff = false) {
    const r = await this.prisma.db.paymentReceipt.findUnique({ where: { id: receiptId }, include: { payment: { include: { order: true, ...faithLinks } } } });
    if (!r) throw notFound('RECEIPT_NOT_FOUND');
    // A seller confirms their own store's receipts; FAITH's staff confirm transfers to FAITH.
    if (asStaff ? r.storeId !== null : !r.storeId) throw notFound('RECEIPT_NOT_FOUND');
    if (r.storeId) await this.seller.ownedStore(r.storeId, userId);
    // Nobody confirms money they say they sent themselves.
    if (r.payerId === userId) throw forbidden('OWN_RECEIPT');
    if (!approve && !reason) throw badRequest('REASON_REQUIRED');
    const subject = faithSubject(r.payment, (await this.appsOf([r.payment.installationId])).get(r.payment.installationId ?? ''));
    const orderId = r.payment.orderId;

    await this.prisma.tx(async (tx) => {
      // The conditional update is the lock: only one decision can win, however many arrive.
      const claimed = await tx.paymentReceipt.updateMany({
        where: { id: r.id, status: 'SUBMITTED' },
        data: { status: approve ? 'APPROVED' : 'REJECTED', reason: approve ? null : reason, decidedById: userId, decidedAt: new Date() },
      });
      if (claimed.count !== 1) throw conflict('RECEIPT_ALREADY_DECIDED');
      if (approve) await this.payments.confirmDirect(tx, r.paymentId);
      await tx.notification.create({
        data: {
          userId: r.payerId,
          kind: approve ? 'receipt.approved' : 'receipt.rejected',
          href: approve ? (orderId ? `/app/orders/${orderId}` : subject.next) : `/checkout/receipt/${r.paymentId}`,
          params: { number: r.payment.order?.number ?? subject.reference, title: reason ?? '' },
        },
      });
    });
    await this.audit.record({ actor: { id: userId }, action: approve ? 'receipt.approved' : 'receipt.rejected', resourceType: 'PaymentReceipt', resourceId: r.id });
    return { id: r.id, status: approve ? 'APPROVED' : 'REJECTED' };
  }
}
