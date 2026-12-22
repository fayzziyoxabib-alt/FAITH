import { SETTING_KEYS } from '@faith/config';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '../src/core/env';
import { createStoreWithProduct, fixtures, payoutCard, TestApp } from './harness';

const t = new TestApp();
beforeAll(() => t.start());
afterAll(() => t.stop());

/** What the browser's own video player sends; download managers and pasted addresses do not. */
const player = { 'Sec-Fetch-Dest': 'video', 'Sec-Fetch-Site': 'same-origin' };

type User = Awaited<ReturnType<TestApp['signUp']>>;

async function directStore(seller: User, opts: { type?: string; priceMinor?: string } = {}) {
  const made = await createStoreWithProduct(t, seller, { type: opts.type ?? 'COURSE', priceMinor: opts.priceMinor ?? '250000', currency: 'UZS' });
  await seller.agent.put(`/v1/seller/stores/${made.store.id}/direct-pay`).send({
    enabled: true, cardNumber: '8600 1234 5678 9012', cardHolder: 'ALISHER KARIMOV', legalName: 'Trade Academy MChJ', tin: '305123456',
    bankName: 'Kapitalbank', accountNumber: '20208000900123456001', mfo: '01018',
  }).expect(200);
  return made;
}

async function checkoutDirect(buyer: User, variantId: string) {
  await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(201);
  return (await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(201)).body as {
    orderId: string; payment: { paymentId: string; provider: string; redirectUrl: string; simulated: boolean };
  };
}

async function sendReceipt(buyer: User, paymentId: string) {
  const file = (await buyer.agent.post('/v1/uploads?purpose=receipt').attach('file', fixtures.png, 'chek.png').expect(201)).body;
  expect(file.storageKey).toMatch(/^private\//);
  return (await buyer.agent.post(`/v1/payments/${paymentId}/receipt`).send({ uploadId: file.id, note: 'Click orqali' }).expect(200)).body;
}

describe('direct payments to the seller, confirmed by receipt', () => {
  it('needs a card or an account once switched on', async () => {
    const seller = await t.signUp(['create']);
    const { store } = await createStoreWithProduct(t, seller, { type: 'COURSE' });
    const r = await seller.agent.put(`/v1/seller/stores/${store.id}/direct-pay`).send({ enabled: true }).expect(422);
    expect(JSON.stringify(r.body)).toContain('DIRECT_PAY_DETAILS_REQUIRED');
    await seller.agent.put(`/v1/seller/stores/${store.id}/direct-pay`).send({ enabled: true, accountNumber: '123' }).expect(422);
    const stranger = await t.signUp(['create']);
    await stranger.agent.get(`/v1/seller/stores/${store.id}/direct-pay`).expect(404);
  });

  it('opens the course once the seller approves the receipt, and books FAITH fee as owed by the seller', async () => {
    const seller = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const stranger = await t.signUp(['discover']);
    const { store, product, variantId } = await directStore(seller);
    const course = (await seller.agent.post('/v1/creator/courses').send({ title: 'Price action', summary: 'Trading', productId: product.id }).expect(201)).body;
    const section = (await seller.agent.post(`/v1/creator/courses/${course.id}/sections`).send({ title: 'Basics' }).expect(201)).body;
    await seller.agent.post(`/v1/creator/sections/${section.id}/lessons`).send({ title: 'Levels', body: 'PAID LESSON' }).expect(201);
    await seller.agent.post(`/v1/creator/courses/${course.id}/published`).send({ published: true }).expect(200);

    const checkout = await checkoutDirect(buyer, variantId);
    expect(checkout.payment).toMatchObject({ provider: 'receipt', simulated: false });
    expect(checkout.payment.redirectUrl).toBe(`/checkout/receipt/${checkout.payment.paymentId}`);
    const pid = checkout.payment.paymentId;

    const view = (await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body;
    expect(view.payTo).toMatchObject({ cardNumber: '8600123456789012', accountNumber: '20208000900123456001', mfo: '01018' });
    expect(view.next).toBe(`/courses/${course.slug}`);
    await stranger.agent.get(`/v1/payments/${pid}/direct`).expect(404);
    // The simulator cannot settle a direct payment.
    await buyer.agent.post(`/v1/payments/${pid}/simulate`).send({ outcome: 'success' }).expect(404);

    const sent = await sendReceipt(buyer, pid);
    expect(sent.receipt.status).toBe('SUBMITTED');
    const stillLocked = (await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body;
    expect(stillLocked.access).toBe(false);

    const list = (await seller.agent.get(`/v1/seller/stores/${store.id}/receipts`).expect(200)).body;
    expect(list).toHaveLength(1);
    const receiptId = list[0].id;
    const note = await t.db.notification.findFirst({ where: { userId: seller.id, kind: 'receipt.submitted' } });
    expect(note).not.toBeNull();

    // The receipt image: for its seller and its buyer, nobody else.
    const img = await seller.agent.get(`/v1/receipts/${receiptId}/file`).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toBe('private, no-store');
    await buyer.agent.get(`/v1/receipts/${receiptId}/file`).expect(200);
    await stranger.agent.get(`/v1/receipts/${receiptId}/file`).expect(404);
    await stranger.agent.post(`/v1/seller/receipts/${receiptId}/decide`).send({ approve: true }).expect(404);

    // A rejection needs a reason, keeps the order open, and the buyer can send a clearer receipt.
    await seller.agent.post(`/v1/seller/receipts/${receiptId}/decide`).send({ approve: false }).expect(400);
    await seller.agent.post(`/v1/seller/receipts/${receiptId}/decide`).send({ approve: false, reason: 'Summa ko‘rinmayapti' }).expect(200);
    const rejected = (await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body;
    expect(rejected.receipt).toMatchObject({ status: 'REJECTED', reason: 'Summa ko‘rinmayapti' });
    expect(rejected.status).toBe('PENDING');
    await sendReceipt(buyer, pid);

    await seller.agent.post(`/v1/seller/receipts/${receiptId}/decide`).send({ approve: true }).expect(200);
    await seller.agent.post(`/v1/seller/receipts/${receiptId}/decide`).send({ approve: true }).expect(409);

    const open = (await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body;
    expect(open.access).toBe(true);
    expect(open.sections[0].lessons[0].body).toBe('PAID LESSON');
    const order = await t.db.order.findUniqueOrThrow({ where: { id: checkout.orderId }, include: { sellerOrders: true } });
    expect(order.status).toBe('PAID');
    expect((await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body.status).toBe('SUCCEEDED');
    expect(await t.db.notification.count({ where: { userId: buyer.id, kind: 'receipt.approved' } })).toBe(1);

    // FAITH received nothing: the seller owes its fee instead of being owed the sale.
    const fee = order.sellerOrders[0]!.commissionMinor;
    expect(fee).toBeGreaterThan(0n);
    expect(await t.ledgerBalance(`store:${store.id}:payable:UZS`)).toBe(-fee);
    const sale = await t.db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `order:${checkout.orderId}:paid` }, include: { entries: { include: { account: true } } } });
    expect(sale.kind).toBe('sale_direct');
    expect(sale.entries.map((e) => e.account.key)).not.toContain('platform:clearing:UZS');
    // A store that owes FAITH pays out nothing until it settles.
    await t.verifyIdentity(seller.id);
    const payout = await seller.agent.post('/v1/payouts').send({ accountKey: `store:${store.id}:payable:UZS`, amountMinor: '1000', idempotencyKey: t.unique('payout'), destination: payoutCard });
    expect([payout.status, payout.body.error.code]).toEqual([409, 'STORE_OWES_FAITH']);

    // A refund here is the seller returning the money; FAITH gives its fee back, and access ends.
    const item = await t.db.orderItem.findFirstOrThrow({ where: { orderId: checkout.orderId } });
    const refund = (await buyer.agent.post(`/v1/orders/${checkout.orderId}/refunds`).send({ orderItemId: item.id, reason: 'Not for me' }).expect(201)).body;
    await seller.agent.post(`/v1/seller/refunds/${refund.id}/decide`).send({ approve: true }).expect(200);
    expect(await t.ledgerBalance(`store:${store.id}:payable:UZS`)).toBe(0n);
    const back = await t.db.ledgerTransaction.findUniqueOrThrow({ where: { idempotencyKey: `refund:${refund.id}` }, include: { entries: { include: { account: true } } } });
    expect(back.entries.map((e) => e.account.key)).not.toContain('platform:clearing:UZS');
    expect((await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body.access).toBe(false);
  });

  it('adds the buyer to a VIP community on approval, with no one adding them by hand', async () => {
    const owner = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const { store, product, variantId } = await directStore(owner, { type: 'MEMBERSHIP' });
    const vip = (await owner.agent.post('/v1/communities').send({ name: t.unique('VIP signals'), description: 'Daily setups', visibility: 'PRIVATE', productId: product.id }).expect(201)).body;
    await owner.agent.post(`/v1/communities/${vip.slug}/posts`).send({ title: 'EURUSD', body: 'Long above 1.0850' }).expect(201);

    const before = (await buyer.agent.get(`/v1/communities/${vip.slug}`).expect(200)).body;
    expect(before.canRead).toBe(false);
    const { payment } = await checkoutDirect(buyer, variantId);
    await sendReceipt(buyer, payment.paymentId);
    const [receipt] = (await owner.agent.get(`/v1/seller/stores/${store.id}/receipts`).expect(200)).body;
    await owner.agent.post(`/v1/seller/receipts/${receipt.id}/decide`).send({ approve: true }).expect(200);

    const after = (await buyer.agent.get(`/v1/communities/${vip.slug}`).expect(200)).body;
    expect(after.canRead).toBe(true);
    expect(after.posts[0].body).toBe('Long above 1.0850');
    expect((await buyer.agent.get(`/v1/payments/${payment.paymentId}/direct`).expect(200)).body.next).toBe(`/communities/${vip.slug}`);
  });

  it('pays a direct-pay store on its own, never in a cart with another store', async () => {
    const a = await t.signUp(['create']);
    const b = await t.signUp(['sell']);
    const buyer = await t.signUp(['discover']);
    const direct = await directStore(a);
    const other = await createStoreWithProduct(t, b, { currency: 'UZS' });
    await buyer.agent.post('/v1/cart/items').send({ variantId: direct.variantId, quantity: 1 }).expect(201);
    await buyer.agent.post('/v1/cart/items').send({ variantId: other.variantId, quantity: 1 }).expect(201);
    const r = await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(400);
    expect(r.body.error.code).toBe('DIRECT_PAY_ONE_STORE');
  });
});

describe('transfers to FAITH card, confirmed by FAITH staff', () => {
  const card = { enabled: true, cardNumber: '9860 1234 5678 9012', cardHolder: 'FAITH FOUNDER', bankName: 'Kapitalbank', confirm: true };
  const faithCard = '9860123456789012';
  let provider: typeof env.PAYMENT_PROVIDER;
  beforeAll(async () => {
    provider = env.PAYMENT_PROVIDER;
    env.PAYMENT_PROVIDER = 'transfer';
    // Card only here: the wallet the reference data sets is tested on its own below.
    await t.db.platformSetting.deleteMany({ where: { key: { in: [SETTING_KEYS.transferAccount, SETTING_KEYS.cryptoWallet] } } });
  });
  afterAll(async () => {
    env.PAYMENT_PROVIDER = provider;
    await t.db.platformSetting.deleteMany({ where: { key: SETTING_KEYS.transferAccount } });
  });

  type Queued = { id: string; reference: string; purpose: string; titles: string[] };
  const queue = async (u: User) => (await u.agent.get('/v1/admin/payments/receipts?status=SUBMITTED').expect(200)).body as Queued[];
  const upgrade = (u: User) => u.agent.post('/v1/billing/upgrade').send({ interval: 'MONTHLY', idempotencyKey: t.unique('up'), badgeKind: 'creator' });

  it('sends nobody to pay before a founder sets the card, and leaves nothing behind', async () => {
    const seller = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const { variantId } = await createStoreWithProduct(t, seller, { type: 'COURSE', priceMinor: '100000', currency: 'UZS' });
    await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(201);
    const checkout = await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(409);
    expect(checkout.body.error.code).toBe('TRANSFER_NOT_CONFIGURED');
    expect(await t.db.order.count({ where: { buyerId: buyer.id } })).toBe(0);
    expect((await upgrade(buyer).expect(409)).body.error.code).toBe('TRANSFER_NOT_CONFIGURED');
    expect(await t.db.subscription.count({ where: { userId: buyer.id } })).toBe(0);

    // Where the money goes is the founder's call; other staff, super admins included, cannot change it.
    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'admin');
    await admin.agent.put('/v1/admin/payments/transfer-account').send(card).expect(403);
    const superAdmin = await t.signUp();
    await t.makeStaff(superAdmin.id, 'super_admin');
    expect((await superAdmin.agent.put('/v1/admin/payments/transfer-account').send(card).expect(403)).body.error.code).toBe('FOUNDER_REQUIRED');
    const founder = await t.signUp();
    await t.makeStaff(founder.id, 'founder');
    await founder.agent.put('/v1/admin/payments/transfer-account').send(card).expect(200);
    expect((await admin.agent.get('/v1/admin/payments/transfer-account').expect(200)).body).toMatchObject({ enabled: true, cardNumber: faithCard });

    const paid = (await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(201)).body;
    expect(paid.payment).toMatchObject({ provider: 'transfer', simulated: false, redirectUrl: `/checkout/receipt/${paid.payment.paymentId}` });
  });

  it('turns Pro on once FAITH staff approve the receipt', async () => {
    const buyer = await t.signUp(['discover']);
    const stranger = await t.signUp(['discover']);
    const started = (await upgrade(buyer).expect(201)).body;
    expect(started).toMatchObject({ provider: 'transfer', status: 'PENDING', simulated: false, redirectUrl: `/checkout/receipt/${started.paymentId}` });
    const view = (await buyer.agent.get(`/v1/payments/${started.paymentId}/direct`).expect(200)).body;
    expect(view).toMatchObject({ to: 'faith', purpose: 'SUBSCRIPTION', next: '/app/billing', payTo: { cardNumber: faithCard, cardHolder: 'FAITH FOUNDER' } });
    expect(view.order.number).toMatch(/^PRO-[A-Z0-9]{8}$/);
    await stranger.agent.get(`/v1/payments/${started.paymentId}/direct`).expect(404);
    // The simulator cannot settle a transfer.
    await buyer.agent.post(`/v1/payments/${started.paymentId}/simulate`).send({ outcome: 'success' }).expect(404);

    const support = await t.signUp();
    await t.makeStaff(support.id, 'super_support');
    await sendReceipt(buyer, started.paymentId);
    await buyer.agent.get('/v1/admin/payments/receipts').expect(403);
    const queued = (await queue(support)).find((r) => r.reference === view.order.number)!;
    expect(queued).toMatchObject({ purpose: 'SUBSCRIPTION', titles: ['FAITH Pro · 1'] });
    expect(await t.db.notification.count({ where: { userId: support.id, kind: 'receipt.submitted' } })).toBe(1);
    const file = await support.agent.get(`/v1/admin/payments/receipts/${queued.id}/file`).expect(200);
    expect(file.headers['cache-control']).toBe('private, no-store');

    await support.agent.post(`/v1/admin/payments/receipts/${queued.id}/decide`).send({ approve: true }).expect(200);
    await support.agent.post(`/v1/admin/payments/receipts/${queued.id}/decide`).send({ approve: true }).expect(409);
    expect((await buyer.agent.get('/v1/me').expect(200)).body.plan.key).toBe('pro');
    const told = await t.db.notification.findFirstOrThrow({ where: { userId: buyer.id, kind: 'receipt.approved' } });
    expect(told.href).toBe('/app/billing');
  });

  it('opens a course bought through FAITH and books the seller share for withdrawal', async () => {
    const seller = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const { store, product, variantId } = await createStoreWithProduct(t, seller, { type: 'COURSE', priceMinor: '100000', currency: 'UZS' });
    const course = (await seller.agent.post('/v1/creator/courses').send({ title: 'Swing', summary: 'Trading', productId: product.id }).expect(201)).body;
    const section = (await seller.agent.post(`/v1/creator/courses/${course.id}/sections`).send({ title: 'Basics' }).expect(201)).body;
    await seller.agent.post(`/v1/creator/sections/${section.id}/lessons`).send({ title: 'Trend', body: 'PAID LESSON' }).expect(201);
    await seller.agent.post(`/v1/creator/courses/${course.id}/published`).send({ published: true }).expect(200);

    await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(201);
    const checkout = (await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(201)).body;
    const pid = checkout.payment.paymentId as string;
    const view = (await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body;
    expect(view).toMatchObject({ to: 'faith', next: `/courses/${course.slug}`, payTo: { cardNumber: faithCard } });
    await sendReceipt(buyer, pid);
    // A seller never confirms money that went to FAITH.
    const receipt = await t.db.paymentReceipt.findUniqueOrThrow({ where: { paymentId: pid } });
    expect(receipt.storeId).toBeNull();
    await seller.agent.post(`/v1/seller/receipts/${receipt.id}/decide`).send({ approve: true }).expect(404);
    expect((await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body.access).toBe(false);

    const finance = await t.signUp();
    await t.makeStaff(finance.id, 'finance');
    await finance.agent.post(`/v1/admin/payments/receipts/${receipt.id}/decide`).send({ approve: false }).expect(400);
    await finance.agent.post(`/v1/admin/payments/receipts/${receipt.id}/decide`).send({ approve: false, reason: 'Summa boshqa' }).expect(200);
    expect((await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body.receipt).toMatchObject({ status: 'REJECTED', reason: 'Summa boshqa' });
    await sendReceipt(buyer, pid);
    await finance.agent.post(`/v1/admin/payments/receipts/${receipt.id}/decide`).send({ approve: true }).expect(200);

    expect((await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body.access).toBe(true);
    const payable = await t.ledgerBalance(`store:${store.id}:payable:UZS`);
    expect(payable).toBeGreaterThan(0n);
    expect(payable).toBeLessThan(100000n);
  });

  it('takes an ad budget by transfer, named so staff can match it', async () => {
    const seller = await t.signUp(['sell']);
    const { product } = await createStoreWithProduct(t, seller, { title: t.unique('Promoted') });
    const ad = (await seller.agent.post('/v1/ads').send({ placement: 'MARKETPLACE_TOP', title: 'Bahor aksiyasi', productId: product.id, currency: 'USD', budgetMinor: '5000' }).expect(201)).body;
    const pay = (await seller.agent.post(`/v1/ads/${ad.id}/fund`).send({ idempotencyKey: t.unique('adfund') }).expect(201)).body;
    expect(pay.redirectUrl).toBe(`/checkout/receipt/${pay.paymentId}`);
    const view = (await seller.agent.get(`/v1/payments/${pay.paymentId}/direct`).expect(200)).body;
    expect(view).toMatchObject({ to: 'faith', purpose: 'ADVERTISING', next: '/app/seller/growth', order: { titles: ['Bahor aksiyasi'] } });
    expect(view.order.number).toMatch(/^AD-[A-Z0-9]{8}$/);
    await sendReceipt(seller, pay.paymentId);

    const root = await t.signUp();
    await t.makeStaff(root.id, 'super_admin');
    const queued = (await queue(root)).find((r) => r.reference === view.order.number)!;
    expect(queued).toMatchObject({ purpose: 'ADVERTISING', titles: ['Bahor aksiyasi'] });
    await root.agent.post(`/v1/admin/payments/receipts/${queued.id}/decide`).send({ approve: true }).expect(200);
    expect((await t.db.payment.findUniqueOrThrow({ where: { id: pay.paymentId } })).status).toBe('SUCCEEDED');
    expect((await t.db.notification.findFirstOrThrow({ where: { userId: seller.id, kind: 'receipt.approved' } })).href).toBe('/app/seller/growth');
  });
});

describe("crypto to FAITH's TON wallet", () => {
  const address = 'UQA5rU-pLw9339YpNf0I5YJAEIhbazfZoghf0Kx5dplQYvsp';
  const usdtMaster = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
  const wallet = { enabled: true, address, usdt: true, ton: true, confirm: true };
  const priceUrl = 'https://ton-price.test/v2/rates';
  const realFetch = globalThis.fetch;
  const settings = { key: { in: [SETTING_KEYS.transferAccount, SETTING_KEYS.cryptoWallet] } };
  let provider: typeof env.PAYMENT_PROVIDER;
  let priceSource: string;
  let usdRate: Awaited<ReturnType<typeof t.db.exchangeRate.findUnique>>;
  beforeAll(async () => {
    provider = env.PAYMENT_PROVIDER;
    priceSource = env.TON_PRICE_URL;
    env.PAYMENT_PROVIDER = 'transfer';
    env.TON_PRICE_URL = priceUrl;
    // TON costs $2.50 here; every other request goes out as usual.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return url === priceUrl
        ? new Response(JSON.stringify({ rates: { TON: { prices: { USD: 2.5 } } } }), { headers: { 'content-type': 'application/json' } })
        : realFetch(input, init);
    });
    // 12,900 soum to the dollar.
    usdRate = await t.db.exchangeRate.findUnique({ where: { currency: 'USD' } });
    await t.db.exchangeRate.upsert({
      where: { currency: 'USD' },
      update: { uzsPerUnitMicro: 12_900_000_000n },
      create: { currency: 'USD', uzsPerUnitMicro: 12_900_000_000n, source: 'test', asOf: new Date() },
    });
    await t.db.platformSetting.deleteMany({ where: settings });
  });
  afterAll(async () => {
    env.PAYMENT_PROVIDER = provider;
    env.TON_PRICE_URL = priceSource;
    vi.restoreAllMocks();
    await t.db.platformSetting.deleteMany({ where: settings });
    if (usdRate) await t.db.exchangeRate.update({ where: { currency: 'USD' }, data: usdRate });
    else await t.db.exchangeRate.deleteMany({ where: { currency: 'USD' } });
  });

  async function upload(u: User) {
    return (await u.agent.post('/v1/uploads?purpose=receipt').attach('file', fixtures.png, 'tx.png').expect(201)).body as { id: string };
  }

  it('lets only a founder set the wallet, and only to a real TON address', async () => {
    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'admin');
    await admin.agent.put('/v1/admin/payments/crypto-wallet').send(wallet).expect(403);
    const superAdmin = await t.signUp();
    await t.makeStaff(superAdmin.id, 'super_admin');
    expect((await superAdmin.agent.put('/v1/admin/payments/crypto-wallet').send(wallet).expect(403)).body.error.code).toBe('FOUNDER_REQUIRED');
    const founder = await t.signUp();
    await t.makeStaff(founder.id, 'founder');
    // One wrong character fails the checksum; a wallet takes at least one coin.
    await founder.agent.put('/v1/admin/payments/crypto-wallet').send({ ...wallet, address: address.replace('pLw9', 'pLw8') }).expect(422);
    await founder.agent.put('/v1/admin/payments/crypto-wallet').send({ ...wallet, usdt: false, ton: false }).expect(422);
    await founder.agent.put('/v1/admin/payments/crypto-wallet').send(wallet).expect(200);
    expect((await admin.agent.get('/v1/admin/payments/crypto-wallet').expect(200)).body).toMatchObject({ enabled: true, network: 'TON', address, usdt: true, ton: true });
    expect(await t.db.auditLog.count({ where: { action: 'payments.crypto_wallet_saved', actorId: founder.id } })).toBe(1);

    // The general settings page cannot redirect FAITH's money, not even for a founder.
    for (const key of [SETTING_KEYS.cryptoWallet, SETTING_KEYS.transferAccount]) {
      const r = await founder.agent.put(`/v1/admin/settings/${key}`).send({ value: { enabled: true, address: 'UQ-elsewhere', cardNumber: '8600000000000000' }, confirm: true }).expect(403);
      expect(r.body.error.code).toBe('SET_ON_PAYMENTS_PAGE');
    }
    expect((await t.db.platformSetting.findUniqueOrThrow({ where: { key: SETTING_KEYS.cryptoWallet } })).value).toMatchObject({ address });
    expect(await t.db.platformSetting.count({ where: { key: SETTING_KEYS.transferAccount } })).toBe(0);
  });

  it('takes a course in USD₮ or TON with only the wallet set, at the Central Bank rate', async () => {
    const seller = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const { product, variantId } = await createStoreWithProduct(t, seller, { type: 'COURSE', priceMinor: '12500000', currency: 'UZS' });
    const course = (await seller.agent.post('/v1/creator/courses').send({ title: 'Kripto', summary: 'TON', productId: product.id }).expect(201)).body;
    const section = (await seller.agent.post(`/v1/creator/courses/${course.id}/sections`).send({ title: 'Basics' }).expect(201)).body;
    await seller.agent.post(`/v1/creator/sections/${section.id}/lessons`).send({ title: 'Wallet', body: 'PAID LESSON' }).expect(201);
    await seller.agent.post(`/v1/creator/courses/${course.id}/published`).send({ published: true }).expect(200);

    await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(201);
    const pid = (await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(201)).body.payment.paymentId as string;
    const view = (await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body;
    const memo = view.order.number as string;
    expect(memo).toMatch(/^[A-Z0-9-]+$/);
    expect(view).toMatchObject({ to: 'faith', payTo: null, crypto: { network: 'TON', address, memo, explorer: `https://tonviewer.com/${address}` } });
    // 125,000 soum at 12,900 to the dollar is $9.69 (rounded up), and at $2.50 a TON, 3.88 TON.
    expect(view.crypto.options).toEqual([
      { asset: 'USDT', amount: '9.69', link: `ton://transfer/${address}?jetton=${usdtMaster}&amount=9690000&text=${memo}` },
      { asset: 'TON', amount: '3.88', rate: '2.5000', link: `ton://transfer/${address}?amount=3880000000&text=${memo}` },
    ]);

    // A crypto receipt names its coin, and keeps what the payer was asked to send.
    const file = await upload(buyer);
    await buyer.agent.post(`/v1/payments/${pid}/receipt`).send({ uploadId: file.id, method: 'crypto' }).expect(422);
    const sent = (await buyer.agent.post(`/v1/payments/${pid}/receipt`).send({ uploadId: file.id, method: 'crypto', asset: 'USDT', note: 'tonviewer.com/transaction/abc' }).expect(200)).body;
    expect(sent.receipt).toMatchObject({ status: 'SUBMITTED', method: 'crypto' });
    const receipt = await t.db.paymentReceipt.findUniqueOrThrow({ where: { paymentId: pid } });
    expect(receipt).toMatchObject({ method: 'crypto', quote: '9.69 USDT', storeId: null });

    const finance = await t.signUp();
    await t.makeStaff(finance.id, 'finance');
    const queued = ((await finance.agent.get('/v1/admin/payments/receipts?status=SUBMITTED').expect(200)).body as { id: string }[]).find((r) => r.id === receipt.id);
    expect(queued).toMatchObject({ method: 'crypto', quote: '9.69 USDT', note: 'tonviewer.com/transaction/abc' });
    await finance.agent.post(`/v1/admin/payments/receipts/${receipt.id}/decide`).send({ approve: true }).expect(200);
    expect((await buyer.agent.get(`/v1/courses/${course.slug}`).expect(200)).body.access).toBe(true);
    // A settled payment shows no wallet.
    expect((await buyer.agent.get(`/v1/payments/${pid}/direct`).expect(200)).body.crypto).toBeNull();
  });

  it("never offers crypto for a seller's own card, and offers USD₮ alone without TON's price", async () => {
    const seller = await t.signUp(['create']);
    const buyer = await t.signUp(['discover']);
    const { variantId } = await directStore(seller);
    const { payment } = await checkoutDirect(buyer, variantId);
    expect((await buyer.agent.get(`/v1/payments/${payment.paymentId}/direct`).expect(200)).body).toMatchObject({ to: 'store', crypto: null });
    const file = await upload(buyer);
    const r = await buyer.agent.post(`/v1/payments/${payment.paymentId}/receipt`).send({ uploadId: file.id, method: 'crypto', asset: 'USDT' }).expect(409);
    expect(r.body.error.code).toBe('CRYPTO_UNAVAILABLE');

    env.TON_PRICE_URL = '';
    try {
      const pro = (await buyer.agent.post('/v1/billing/upgrade').send({ interval: 'MONTHLY', idempotencyKey: t.unique('up'), badgeKind: 'creator' }).expect(201)).body;
      const view = (await buyer.agent.get(`/v1/payments/${pro.paymentId}/direct`).expect(200)).body;
      expect(view.crypto.options.map((o: { asset: string }) => o.asset)).toEqual(['USDT']);
      const bad = await buyer.agent.post(`/v1/payments/${pro.paymentId}/receipt`).send({ uploadId: file.id, method: 'crypto', asset: 'TON' }).expect(409);
      expect(bad.body.error.code).toBe('CRYPTO_UNAVAILABLE');
    } finally {
      env.TON_PRICE_URL = priceUrl;
    }
  });
});

describe('one device per account', () => {
  it('signs the earlier device out, says why, and leaves staff alone', async () => {
    const u = await t.signUp(['discover']);
    const phone = request.agent(t.app.getHttpServer());
    await phone.post('/v1/auth/login').send({ email: u.email, password: u.password }).expect(200);
    await phone.get('/v1/me').expect(200);
    const old = await u.agent.get('/v1/me').expect(401);
    expect(old.body.error.code).toBe('SESSION_REPLACED');
    expect((await u.agent.get('/v1/courses')).status).toBe(200);

    const staff = await t.signUp();
    await t.makeStaff(staff.id, 'support');
    const second = request.agent(t.app.getHttpServer());
    await second.post('/v1/auth/login').send({ email: staff.email, password: staff.password }).expect(200);
    await staff.agent.get('/v1/me').expect(200);
    await second.get('/v1/me').expect(200);
  });
});

describe('protected video', () => {
  async function paidLesson() {
    const creator = await t.signUp(['create']);
    const student = await t.signUp(['discover']);
    const { product, variantId } = await createStoreWithProduct(t, creator, { type: 'COURSE', priceMinor: '2000' });
    const course = (await creator.agent.post('/v1/creator/courses').send({ title: 'Scalping', summary: 'Fast', productId: product.id }).expect(201)).body;
    const section = (await creator.agent.post(`/v1/creator/courses/${course.id}/sections`).send({ title: 'One' }).expect(201)).body;
    const lesson = (await creator.agent.post(`/v1/creator/sections/${section.id}/lessons`).send({ title: 'Entry' }).expect(201)).body;
    const video = (await creator.agent.post('/v1/uploads?purpose=lesson').attach('file', fixtures.mp4, 'entry.mp4').expect(201)).body;
    const set = (await creator.agent.put(`/v1/creator/lessons/${lesson.id}/video`).send({ uploadId: video.id, access: 'paid' }).expect(200)).body;
    expect(set.access).toBe('paid');
    await creator.agent.post(`/v1/creator/courses/${course.id}/published`).send({ published: true }).expect(200);
    await student.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(201);
    const c = (await student.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('attempt') }).expect(201)).body;
    await student.agent.post(`/v1/payments/${c.payment.paymentId}/simulate`).send({ outcome: 'success' }).expect(200);
    return { creator, student, lesson, course };
  }

  it('serves video only to the browser player, not to download managers or a pasted address', async () => {
    const { creator, student, lesson, course } = await paidLesson();
    await student.agent.get(`/v1/lessons/${lesson.id}/stream`).set(player).set('Range', 'bytes=0-99').expect(206);
    // IDM and similar tools fetch with the viewer's cookies but without the player's labels.
    await student.agent.get(`/v1/lessons/${lesson.id}/stream`).set('Range', 'bytes=0-99').expect(403);
    await student.agent.get(`/v1/lessons/${lesson.id}/stream`).set({ ...player, 'Sec-Fetch-Dest': 'empty' }).expect(403);
    await student.agent.get(`/v1/lessons/${lesson.id}/stream`).set({ ...player, 'Sec-Fetch-Site': 'cross-site' }).expect(403);
    // iPhone's media player sends no labels, but names itself.
    await student.agent.get(`/v1/lessons/${lesson.id}/stream`).set('User-Agent', 'AppleCoreMedia/1.0.0.21A329 (iPhone; U; CPU OS 17_0 like Mac OS X)').set('Range', 'bytes=0-9').expect(206);

    // Switched to free, the lesson plays for anyone.
    await t.http.get(`/v1/lessons/${lesson.id}/stream`).set(player).expect(401);
    await creator.agent.put(`/v1/creator/lessons/${lesson.id}/access`).send({ access: 'free' }).expect(200);
    await t.http.get(`/v1/lessons/${lesson.id}/stream`).set(player).set('Range', 'bytes=0-9').expect(206);
    expect((await t.http.get(`/v1/courses/${course.slug}`).expect(200)).body.sections[0].lessons[0]).toMatchObject({ isPreview: true, locked: false });
  });

  it('warns on each capture attempt and blocks the account for a day on the third', async () => {
    const { creator, student, lesson } = await paidLesson();
    const first = (await student.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(first).toMatchObject({ strikes: 1, limit: 3, blockedUntil: null });
    // A held key fires twice; it counts once.
    const again = (await student.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(again.strikes).toBe(1);
    // The creator never gets strikes on their own video.
    const own = (await creator.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(own).toMatchObject({ strikes: 0, exempt: true });

    await t.db.securityEvent.updateMany({ where: { userId: student.id, kind: 'content.violation' }, data: { createdAt: new Date(Date.now() - 60_000) } });
    await t.db.securityEvent.create({ data: { userId: student.id, kind: 'content.violation', createdAt: new Date(Date.now() - 30_000) } });
    const third = (await student.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(third.strikes).toBe(3);
    expect(new Date(third.blockedUntil).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    const me = await student.agent.get('/v1/me').expect(401);
    expect(me.body.error.code).toBe('ACCOUNT_TEMP_BLOCKED');
    const login = await t.http.post('/v1/auth/login').send({ email: student.email, password: student.password }).expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_TEMP_BLOCKED');

    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'super_admin');
    const listed = (await admin.agent.get(`/v1/admin/users?q=${encodeURIComponent(student.email)}`).expect(200)).body;
    expect(listed.items[0].contentBlockedUntil).not.toBeNull();
    await admin.agent.post(`/v1/admin/users/${student.id}/unblock`).expect(200);
    const back = request.agent(t.app.getHttpServer());
    await back.post('/v1/auth/login').send({ email: student.email, password: student.password }).expect(200);
    // Earlier strikes are spent: counting starts again after the block.
    await t.db.securityEvent.updateMany({ where: { userId: student.id, kind: 'content.violation' }, data: { createdAt: new Date(Date.now() - 120_000) } });
    const next = (await back.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(next).toMatchObject({ strikes: 1, blockedUntil: null });
  });

  it('lets only the founder capture FAITH; super admins and staff stay protected like everyone else', async () => {
    const { student, lesson } = await paidLesson();
    await t.http.get('/v1/protection/capture').expect(401);
    expect((await student.agent.get('/v1/protection/capture').expect(200)).body).toEqual({ allowed: false });

    for (const role of ['super_admin', 'admin', 'super_support', 'support'] as const) {
      const staff = await t.signUp();
      await t.makeStaff(staff.id, role);
      expect((await staff.agent.get('/v1/protection/capture').expect(200)).body).toEqual({ allowed: false });
      const strike = (await staff.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
      expect(strike).toMatchObject({ strikes: 1, exempt: false });
    }

    const founder = await t.signUp();
    await t.makeStaff(founder.id, 'founder');
    expect((await founder.agent.get('/v1/protection/capture').expect(200)).body).toEqual({ allowed: true });
    const free = (await founder.agent.post('/v1/protection/violations').send({ kind: 'screenshot_key', contentId: lesson.id }).expect(200)).body;
    expect(free).toMatchObject({ strikes: 0, exempt: true });
  });

  it('streams VIP post video to members only; only owners and moderators post video', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover']);
    const outsider = await t.signUp(['discover']);
    const vip = (await owner.agent.post('/v1/communities').send({ name: t.unique('VIP room'), description: 'Members', visibility: 'PRIVATE' }).expect(201)).body;
    await t.db.communityMember.create({ data: { communityId: vip.id, userId: member.id } });

    const video = (await owner.agent.post('/v1/uploads?purpose=post').attach('file', fixtures.mp4, 'setup.mp4').expect(201)).body;
    const post = (await owner.agent.post(`/v1/communities/${vip.slug}/posts`).send({ title: 'Setup', body: 'Watch', videoUploadId: video.id }).expect(201)).body;
    expect(post.hasVideo).toBe(true);
    expect(JSON.stringify(post)).not.toContain(video.storageKey);

    const mine = (await member.agent.post('/v1/uploads?purpose=post').attach('file', fixtures.mp4, 'mine.mp4').expect(201)).body;
    await member.agent.post(`/v1/communities/${vip.slug}/posts`).send({ title: 'Mine', body: 'x', videoUploadId: mine.id }).expect(403);

    const view = (await member.agent.get(`/v1/communities/${vip.slug}`).expect(200)).body;
    expect(view.posts[0].hasVideo).toBe(true);
    expect(JSON.stringify(view)).not.toContain(video.storageKey);
    await member.agent.get(`/v1/posts/${post.id}/stream`).set(player).set('Range', 'bytes=0-99').expect(206);
    await member.agent.get(`/v1/posts/${post.id}/stream`).expect(403);
    await outsider.agent.get(`/v1/posts/${post.id}/stream`).set(player).expect(403);
    await t.http.get(`/v1/posts/${post.id}/stream`).set(player).expect(401);
  });
});
