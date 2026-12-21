import { holdListings } from '@faith/automation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buy, createStoreWithProduct, TestApp } from './harness';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Offer = { interval: string; intro: boolean; todayMinor: string; listMinor: string; nextMinor: string; nextAt: string; offPct: number };

/**
 * Pro as the founder set it on 2026-12-22: a first month at a lower price once, a year paid at
 * once for less, paying the next period ahead, listings off sale while Pro is over, and a free
 * account that only looks and buys.
 */
describe('Pro plans', () => {
  const t = new TestApp();
  beforeAll(async () => {
    await t.start();
    // The first month for 990 cents against 19.00, a year for 190.00 against 228.00.
    await t.db.subscriptionPlan.update({ where: { key: 'pro' }, data: { introMonthlyMinor: 990n } });
  });
  afterAll(async () => {
    await t.db.subscriptionPlan.update({ where: { key: 'pro' }, data: { introMonthlyMinor: null } });
    await t.stop();
  });

  const pay = async (p: Person, interval: 'MONTHLY' | 'YEARLY') => {
    const started = (await p.agent.post('/v1/billing/upgrade').send({ interval, idempotencyKey: t.unique('up'), badgeKind: 'seller' }).expect(201)).body as { paymentId: string };
    await p.agent.post(`/v1/payments/${started.paymentId}/simulate`).send({ outcome: 'success' }).expect(200);
  };
  const state = async (p: Person) => (await p.agent.get('/v1/billing/state').expect(200)).body as {
    quote: { offers: Offer[] }; next: { amountMinor: string; at: string } | null; subscription: { currentPeriodEnd: string } | null;
  };
  const subs = (userId: string) => t.db.subscription.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });

  it('gives the first month cheaper once, sells a year at a discount, and adds a period paid ahead', async () => {
    const p = await t.signUp();
    const [monthly, yearly] = (await state(p)).quote.offers;
    expect(monthly).toMatchObject({ interval: 'MONTHLY', intro: true, todayMinor: '990', listMinor: '1900', nextMinor: '1900' });
    expect(yearly).toMatchObject({ interval: 'YEARLY', intro: false, todayMinor: '19000', listMinor: '22800', offPct: 17 });

    await pay(p, 'MONTHLY');
    const [first] = await subs(p.id);
    expect([first!.priceMinor, first!.intro]).toEqual([990n, true]);
    const now = await state(p);
    // The next payment is the usual price, on the day this period ends.
    expect(now.next).toEqual({ amountMinor: '1900', currency: 'USD', at: first!.currentPeriodEnd!.toISOString() });
    expect(now.quote.offers[0]).toMatchObject({ intro: false, todayMinor: '1900' });

    // The offer is once: whatever the page sends, the second month costs the usual price.
    await pay(p, 'MONTHLY');
    const [, second] = await subs(p.id);
    expect([second!.priceMinor, second!.intro]).toEqual([1900n, false]);
    expect(second!.currentPeriodStart).toEqual(first!.currentPeriodEnd);

    await pay(p, 'YEARLY');
    const [, , year] = await subs(p.id);
    expect(year!.priceMinor).toBe(19000n);
    expect(year!.currentPeriodStart).toEqual(second!.currentPeriodEnd);
    const end = new Date(second!.currentPeriodEnd!);
    end.setUTCFullYear(end.getUTCFullYear() + 1);
    expect(year!.currentPeriodEnd).toEqual(end);
  });

  it('takes what a person sells off sale when Pro ends, and puts it back when they pay again', async () => {
    const seller = await t.signUp(['sell']);
    const buyer = await t.signUp();
    const { product, variantId } = await createStoreWithProduct(t, seller);
    await buy(t, buyer, variantId);
    await t.db.subscription.updateMany({ where: { userId: seller.id }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });

    expect((await holdListings(t.db)).held).toBeGreaterThanOrEqual(1);
    await t.http.get(`/v1/marketplace/products/${product.slug}`).expect(404);
    await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(404);
    // Who bought keeps it.
    expect((await buyer.agent.get('/v1/library').expect(200)).body.map((e: { product: { id: string } }) => e.product.id)).toContain(product.id);

    await pay(seller, 'MONTHLY');
    await t.http.get(`/v1/marketplace/products/${product.slug}`).expect(200);
    expect(await t.db.planHold.count({ where: { userId: seller.id } })).toBe(0);
  });

  it('counts only money that really moved in the staff overview, and the simulator apart', async () => {
    const finance = await t.signUp();
    await t.makeStaff(finance.id, 'finance');
    const payer = await t.signUp([], { displayName: 'Real Payer' });
    const before = (await finance.agent.get('/v1/admin/overview').expect(200)).body as { inflow: { purpose: string; currency: string; amountMinor: string }[] };
    const had = BigInt(before.inflow.find((x) => x.purpose === 'SUBSCRIPTION' && x.currency === 'UZS')?.amountMinor ?? '0');
    // A Pro paid by transfer to FAITH's card and confirmed: real money.
    await t.db.payment.create({
      data: { purpose: 'SUBSCRIPTION', provider: 'transfer', providerRef: t.unique('ref'), amountMinor: 9_900_000n, currency: 'UZS', idempotencyKey: t.unique('k'), payerId: payer.id, status: 'SUCCEEDED', capturedAt: new Date() },
    });
    // A sale through the simulator: test data.
    const seller = await t.signUp(['sell']);
    const { variantId } = await createStoreWithProduct(t, seller);
    await buy(t, payer, variantId);

    const o = (await finance.agent.get('/v1/admin/overview').expect(200)).body as {
      inflow: { purpose: string; currency: string; amountMinor: string }[]; revenue: { stream: string; currency: string; amountMinor: string }[];
      recent: { payer: string; purpose: string; provider: string }[]; simulated: { currency: string; count: number }[];
    };
    expect(BigInt(o.inflow.find((x) => x.purpose === 'SUBSCRIPTION' && x.currency === 'UZS')!.amountMinor) - had).toBe(9_900_000n);
    expect(o.inflow.some((x) => x.purpose === 'ORDER' && x.currency === 'USD')).toBe(false);
    expect(o.revenue.some((r) => r.stream === 'subscription' && r.currency === 'UZS')).toBe(true);
    expect(o.recent[0]).toMatchObject({ payer: 'Real Payer', purpose: 'SUBSCRIPTION', provider: 'transfer' });
    expect(o.simulated.find((x) => x.currency === 'USD')!.count).toBeGreaterThan(0);
    await payer.agent.get('/v1/admin/overview').expect(403);
  });

  it('lets a free account look and buy, and nothing more', async () => {
    const free = await t.signUp();
    const pro = await t.signUp(['sell']);
    await free.agent.post('/v1/conversations').send({ recipientId: pro.id, subject: 'Hi', body: 'Salom' }).expect(403);
    await free.agent.post('/v1/meetings').send({ title: 'Call' }).expect(403);
    // Someone with Pro writes first: the free account may answer.
    const conv = (await pro.agent.post('/v1/conversations').send({ recipientId: free.id, subject: 'Order', body: 'Salom' }).expect(201)).body as { id: string };
    await free.agent.post(`/v1/conversations/${conv.id}/messages`).send({ body: 'Rahmat' }).expect(201);

    const { variantId } = await createStoreWithProduct(t, pro);
    await buy(t, free, variantId);
  });
});
