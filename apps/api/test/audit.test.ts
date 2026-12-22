import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buy, createStoreWithProduct, TestApp } from './harness';

/** The behaviour the 2026-12-21 audit asked for, kept true. */
describe('audit fixes', () => {
  const t = new TestApp();
  beforeAll(async () => { await t.start(); });
  afterAll(async () => { await t.stop(); });

  it('sends a product a moderator turned down back to review, not to the shop window', async () => {
    const seller = await t.signUp(['sell']);
    const mod = await t.signUp();
    await t.makeStaff(mod.id, 'moderator');
    const { product } = await createStoreWithProduct(t, seller);
    await mod.agent.post(`/v1/admin/products/${product.id}/moderate`).send({ approve: false, note: 'Not allowed' }).expect(200);
    const again = (await seller.agent.post(`/v1/seller/products/${product.id}/publish`).expect(200)).body as { status: string };
    expect(again.status).toBe('IN_REVIEW');
    await t.http.get(`/v1/marketplace/products/${product.slug}`).expect(404);
  });

  it('stops selling for a suspended seller, and lets them back when reinstated', async () => {
    const seller = await t.signUp(['sell']);
    const buyer = await t.signUp();
    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'admin');
    const { product, variantId } = await createStoreWithProduct(t, seller);
    const status = (s: string) => admin.agent.post(`/v1/admin/users/${seller.id}/status`).send({ status: s, reason: 'Audit test', confirm: true }).expect(200);

    await status('SUSPENDED');
    await t.http.get(`/v1/marketplace/products/${product.slug}`).expect(404);
    await buyer.agent.post('/v1/cart/items').send({ variantId, quantity: 1 }).expect(404);
    await status('ACTIVE');
    await buy(t, buyer, variantId);
  });

  it('takes a deleted seller\'s shop down with the account', async () => {
    const seller = await t.signUp(['sell']);
    const { product } = await createStoreWithProduct(t, seller);
    await seller.agent.post('/v1/auth/delete-account').send({ password: seller.password, confirm: 'DELETE' }).expect(200);
    expect((await t.db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe('ARCHIVED');
    expect((await t.db.store.findFirstOrThrow({ where: { ownerId: seller.id } })).status).toBe('SUSPENDED');
  });

  it('takes no payment inside the phone apps, and leaves everything else to them', async () => {
    const buyer = await t.signUp();
    const inApp = 'Mozilla/5.0 (Linux; Android 15) FAITHApp/2.4.0 (Android) FAITHAppView';
    const refused = await buyer.agent.post('/v1/billing/upgrade').set('user-agent', inApp).send({ interval: 'MONTHLY', idempotencyKey: t.unique('k'), badgeKind: 'seller' }).expect(403);
    expect(refused.body.error.code).toBe('PURCHASE_NOT_IN_APP');
    await buyer.agent.post('/v1/checkout').set('user-agent', inApp).send({ idempotencyKey: t.unique('k') }).expect(403);
    // The app's own screens (not the web view) and everything that is not a purchase pass.
    await buyer.agent.post('/v1/checkout').set('user-agent', 'FAITHApp/2.4.0 (Android)').send({ idempotencyKey: t.unique('k') }).expect(400);
    await buyer.agent.get('/v1/me').set('user-agent', inApp).expect(200);
  });

  it('closes a refunded paid community again', async () => {
    const seller = await t.signUp(['sell']);
    const buyer = await t.signUp();
    const { product, variantId } = await createStoreWithProduct(t, seller);
    const community = await t.db.community.create({
      data: { slug: t.unique('vip'), name: 'VIP', description: 'Paid', visibility: 'PRIVATE', ownerId: seller.id, productId: product.id },
    });
    const order = await buy(t, buyer, variantId);
    expect((await buyer.agent.get(`/v1/communities/${community.slug}`).expect(200)).body.canRead).toBe(true);
    await t.db.digitalEntitlement.updateMany({ where: { userId: buyer.id, productId: product.id }, data: { status: 'REVOKED' } });
    expect(order.orderId).toBeTruthy();
    expect((await buyer.agent.get(`/v1/communities/${community.slug}`).expect(200)).body.canRead).toBe(false);
  });
});
