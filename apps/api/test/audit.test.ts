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

  it('offers nothing for sale inside the phone apps', async () => {
    const seller = await t.signUp(['sell']);
    const { product } = await createStoreWithProduct(t, seller);
    const word = t.unique('findme');
    await t.db.product.update({ where: { id: product.id }, data: { title: `${word} paid` } });
    const video = (title: string, productId: string | null) => t.db.video.create({ data: { ownerId: seller.id, title, fileKey: t.unique('video'), mime: 'video/mp4', sizeBytes: 1, productId } });
    await video(`${word} sold`, product.id);
    await video(`${word} open`, null);
    const inApp = 'Mozilla/5.0 (Linux; Android 15) FAITHApp/2.4.2 (Android) FAITHAppView';
    const titles = (rows: { title: string }[]) => rows.map((r) => r.title).sort();

    const web = await t.http.get(`/v1/search?q=${word}`).expect(200);
    expect(titles(web.body.products)).toEqual([`${word} paid`]);
    expect(titles(web.body.videos)).toEqual([`${word} open`, `${word} sold`]);
    const app = await t.http.get(`/v1/search?q=${word}`).set('user-agent', inApp).expect(200);
    expect(app.body.products).toEqual([]);
    expect(titles(app.body.videos)).toEqual([`${word} open`]);

    expect((await t.http.get(`/v1/videos?q=${word}`).expect(200)).body.total).toBe(2);
    const free = await t.http.get(`/v1/videos?q=${word}&free=1`).expect(200);
    expect(titles(free.body.items)).toEqual([`${word} open`]);
    expect(free.body.total).toBe(1);
    // The marketplace asks for products that cost nothing the same way.
    const listed = await t.http.get(`/v1/marketplace/products?q=${word}&maxPrice=0`).expect(200);
    expect(listed.body.total).toBe(0);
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
