import { SETTING_KEYS } from '@faith/config';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MediaService } from '../src/core/media.service';
import { SettingsService } from '../src/core/platform.services';
import { RecordingsService } from '../src/live/recordings.service';
import { fixtures, TestApp } from './harness';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
const HOUR = 3_600_000;
const PLAYER = { 'sec-fetch-dest': 'video', range: 'bytes=0-99' };

/**
 * FAITH v2: an application that asks each kind of applicant its own questions, the joining fee and
 * the private link, logins made by the founder, recordings that live for 48 hours, paid videos,
 * and features kept inside the apps.
 */
describe('v2', () => {
  const t = new TestApp();
  let founder: Person;

  beforeAll(async () => {
    await t.start();
    founder = await t.signUp([], { displayName: 'Founder' });
    await t.makeStaff(founder.id, 'founder');
  });
  afterAll(async () => { await t.stop(); });

  const upload = async (p: Person, purpose = 'verification', file = fixtures.png, name = 'doc.png') =>
    (await p.agent.post(`/v1/uploads?purpose=${purpose}`).attach('file', file, name).expect(201)).body as { id: string };
  const signIn = async (username: string, password: string) => {
    const agent = request.agent(t.app.getHttpServer());
    await agent.post('/v1/auth/login').send({ email: username, password }).expect(200);
    return agent;
  };

  it('asks a solo teacher and a university different things', async () => {
    const teacher = await t.signUp([], { displayName: 'Malika Yusupova' });
    const org = (await teacher.agent.post('/v1/orgs').send({
      name: 'Malika English', type: 'SOLO_TEACHER', details: { leaderName: 'Malika Yusupova', subjects: 'English', facultyCount: '9' },
    }).expect(201)).body as { id: string; details: Record<string, string> };
    // A question that is not asked of a solo teacher is not stored.
    expect(org.details).toEqual({ leaderName: 'Malika Yusupova', subjects: 'English' });

    const passport = await upload(teacher);
    const selfie = await upload(teacher);
    const send = (body: object) => teacher.agent.post('/v1/verifications').send({ kind: 'ORGANIZATION', orgId: org.id, ...body });
    const both = [{ kind: 'passport', uploadId: passport.id }, { kind: 'selfie', uploadId: selfie.id }];
    const missing = await send({ documents: both }).expect(400);
    expect(missing.body.error).toMatchObject({ code: 'DETAILS_REQUIRED', details: { fields: ['experienceYears', 'lessonFormat'] } });
    const application = { experienceYears: '6', lessonFormat: 'recorded' };
    expect((await send({ application: { ...application, lessonFormat: 'radio' }, documents: both }).expect(400)).body.error.code).toBe('FIELD_INVALID');
    expect((await send({ application, documents: both.slice(0, 1) }).expect(400)).body.error.code).toBe('DOCUMENTS_REQUIRED');
    // No tax number and no licence: a person teaching alone has neither.
    await send({ application, documents: both }).expect(201);

    const rector = await t.signUp();
    const uni = (await rector.agent.post('/v1/orgs').send({ name: 'Uni', type: 'UNIVERSITY' }).expect(201)).body as { id: string };
    const licence = await upload(rector);
    const refused = await rector.agent.post('/v1/verifications').send({ kind: 'ORGANIZATION', orgId: uni.id, documents: [{ kind: 'license', uploadId: licence.id }] }).expect(400);
    expect(refused.body.error.details.fields).toEqual(['legalName', 'tin', 'licenseNumber', 'leaderName', 'studentCount']);
  });

  it('opens a campus after its fee, with a private link and logins from the founder', async () => {
    const owner = await t.signUp([], { displayName: 'Centre Owner' });
    const stranger = await t.signUp();
    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'super_admin');
    const org = (await owner.agent.post('/v1/orgs').send({ name: t.unique('Najot Centre'), type: 'LEARNING_CENTER' }).expect(201)).body as { id: string };

    // Prices are the founder's: a super admin cannot set them, here or through the settings editor.
    const prices = { currency: 'UZS', prices: { LEARNING_CENTER: '50000000' } };
    await admin.agent.put('/v1/admin/campuses/prices').send(prices).expect(403);
    await admin.agent.put(`/v1/admin/settings/${SETTING_KEYS.campusPrices}`).send({ value: prices, confirm: true }).expect(403);
    await founder.agent.put('/v1/admin/campuses/prices').send(prices).expect(200);

    await owner.agent.post(`/v1/orgs/${org.id}/access/checkout`).send({ idempotencyKey: 'attempt-1' }).expect(409);
    await t.db.organization.update({ where: { id: org.id }, data: { status: 'VERIFIED', verifiedAt: new Date() } });
    await stranger.agent.get(`/v1/orgs/${org.id}/access`).expect(404);
    expect((await owner.agent.post(`/v1/orgs/${org.id}/students`).send({ students: [{ name: 'Ali Valiyev' }] })).status).toBe(403);
    await owner.agent.post(`/v1/orgs/${org.id}/join-code`).send({}).expect(409).expect((r) => expect(r.body.error.code).toBe('CAMPUS_PAYMENT_REQUIRED'));

    const pay = (await owner.agent.post(`/v1/orgs/${org.id}/access/checkout`).send({ idempotencyKey: 'attempt-2' }).expect(200)).body as { paymentId: string; amountMinor: string };
    expect(pay.amountMinor).toBe('50000000');
    await owner.agent.post(`/v1/payments/${pay.paymentId}/simulate`).send({ outcome: 'success' }).expect(200);
    const state = (await owner.agent.get(`/v1/orgs/${org.id}/access`).expect(200)).body as { token: string; dueAt: string; issuedAt: string | null; paidAt: string };
    expect(new Date(state.dueAt).getTime() - new Date(state.paidAt).getTime()).toBe(24 * HOUR);
    await owner.agent.post(`/v1/orgs/${org.id}/join-code`).send({}).expect(200);
    await owner.agent.post(`/v1/orgs/${org.id}/access/checkout`).send({ idempotencyKey: 'attempt-3' }).expect(409);

    // The link works without an account and says nothing about people or money.
    const link = (await t.http.get(`/v1/access/${state.token}`).expect(200)).body as Record<string, unknown>;
    expect(Object.keys(link).sort()).toEqual(['dueAt', 'issuedAt', 'logoKey', 'name', 'type']);
    await t.http.get('/v1/access/not-a-real-token').expect(404);

    // Only the founder makes logins.
    const login = { name: 'Centre Admin', orgId: org.id };
    await admin.agent.post('/v1/admin/accounts').send(login).expect(403);
    const made = (await founder.agent.post('/v1/admin/accounts').send(login).expect(200)).body as { username: string; password: string };
    const agent = await signIn(made.username, made.password);
    const me = (await agent.get('/v1/me').expect(200)).body as { roles: string[]; mustChangePassword: boolean; activeWorkspace: string };
    expect(me).toMatchObject({ mustChangePassword: true, activeWorkspace: 'campus' });
    expect(me.roles).toContain('university');
    await agent.get(`/v1/orgs/${org.id}/manage`).expect(200);
    expect((await owner.agent.get(`/v1/orgs/${org.id}/access`)).body.issuedAt).not.toBeNull();
  });

  it('lets the founder make support logins and run any organization', async () => {
    const made = (await founder.agent.post('/v1/admin/accounts').send({ name: 'Support One', username: 'support_one', password: 'my-own-password-1', mustChange: false, roles: ['support'] }).expect(200)).body as { id: string; password: string };
    expect(made.password).toBe('my-own-password-1');
    await founder.agent.post('/v1/admin/accounts').send({ name: 'Other', username: 'support_one', roles: ['support'] }).expect(409);
    await founder.agent.post('/v1/admin/accounts').send({ name: 'Nobody' }).expect(422);
    await founder.agent.post('/v1/admin/accounts').send({ name: 'Boss', roles: ['founder'] }).expect(422);
    const support = await signIn('support_one', 'my-own-password-1');
    await support.get('/v1/admin/support/chats').expect(200);
    await support.get('/v1/admin/accounts').expect(403);
    await support.get('/v1/admin/payments/receipts').expect(403);

    // A new password signs the old session out. Nobody else's account can be touched this way.
    const fresh = (await founder.agent.post(`/v1/admin/accounts/${made.id}/reset-password`).expect(200)).body as { password: string };
    await support.get('/v1/me').expect(401);
    await signIn('support_one', fresh.password);
    const person = await t.signUp();
    await founder.agent.post(`/v1/admin/accounts/${person.id}/reset-password`).expect(404);
    expect(JSON.stringify((await founder.agent.get('/v1/admin/accounts').expect(200)).body)).not.toContain(fresh.password);

    const campus = (await founder.agent.post('/v1/admin/accounts').send({ name: 'Rector', newOrg: { name: 'Founder Made University', type: 'UNIVERSITY' } }).expect(200)).body as { orgId: string };
    expect((await founder.agent.get(`/v1/orgs/${campus.orgId}/manage`).expect(200)).body.myRole).toBe('OWNER');
    const me = (await founder.agent.get('/v1/me').expect(200)).body as { pro: boolean; workspaces: string[] };
    expect(me.pro).toBe(true);
    expect(me.workspaces).toEqual(expect.arrayContaining(['seller', 'creator', 'campus', 'admin']));
  });

  it('keeps a finished lesson for 48 hours for the teacher and the rector, then deletes it for good', async () => {
    const rector = await t.signUp([], { displayName: 'Rector' });
    const teacher = await t.signUp(['create'], { displayName: 'Teacher' });
    const stranger = await t.signUp();
    await t.givePro(stranger.id);
    const org = await t.db.organization.create({
      data: { name: 'Rec Uni', slug: t.unique('rec-uni'), type: 'UNIVERSITY', status: 'VERIFIED', members: { create: [{ userId: rector.id, role: 'OWNER' }, { userId: teacher.id, role: 'TEACHER' }] } },
    });
    const recordings = t.app.get(RecordingsService);
    // What earlier tests left over would be counted with this one's.
    await t.db.liveRecording.deleteMany();
    await t.db.liveStream.deleteMany({ where: { status: 'ENDED' } });
    await t.db.meeting.deleteMany({ where: { endedAt: { not: null } } });
    const media = t.app.get(MediaService);

    // A campus teacher's meeting is recorded unless they say otherwise; anyone else's is not.
    const lesson = (await teacher.agent.post('/v1/meetings').send({ title: 'Algebra' }).expect(201)).body as { code: string; record: boolean };
    expect(lesson.record).toBe(true);
    expect((await stranger.agent.post('/v1/meetings').send({ title: 'Chat' }).expect(201)).body.record).toBe(false);
    await teacher.agent.post(`/v1/meetings/${lesson.code}/join`).send({}).expect(200);
    await stranger.agent.post(`/v1/meetings/${lesson.code}/moderate`).send({ action: 'record' }).expect(403);
    await teacher.agent.post(`/v1/meetings/${lesson.code}/moderate`).send({ action: 'record' }).expect(200);
    await teacher.agent.post(`/v1/meetings/${lesson.code}/moderate`).send({ action: 'record' }).expect(200);
    expect(await t.db.liveRecording.count({ where: { orgId: org.id } })).toBe(1);
    await teacher.agent.post(`/v1/meetings/${lesson.code}/moderate`).send({ action: 'end' }).expect(200);

    const seen = (await rector.agent.get('/v1/recordings').expect(200)).body as { items: { id: string; token: string; status: string; expiresAt: string; endedAt: string }[] };
    expect(seen.items).toHaveLength(1);
    const rec = seen.items[0]!;
    expect(rec.status).toBe('READY');
    expect(new Date(rec.expiresAt).getTime() - new Date(rec.endedAt).getTime()).toBe(48 * HOUR);
    expect((await stranger.agent.get('/v1/recordings').expect(200)).body.items).toHaveLength(0);
    await stranger.agent.delete(`/v1/recordings/${rec.id}`).expect(404);
    await t.http.get(`/v1/recordings/${rec.token}`).expect(401);

    // The file plays only through a player, and only with the link.
    const row = await t.db.liveRecording.findUniqueOrThrow({ where: { id: rec.id } });
    const { StorageService } = await import('../src/core/adapters');
    const store = t.app.get(StorageService).store;
    await store.put(row.fileKey, fixtures.mp4, 'video/mp4');
    await rector.agent.get(`/v1/recordings/${rec.token}/stream`).expect(403);
    await rector.agent.get(`/v1/recordings/${rec.token}/stream`).set(PLAYER).expect(206);
    expect((await rector.agent.get(`/v1/recordings/${rec.token}`).expect(200)).body.title).toBe('Algebra');

    // A broadcast is recorded by itself and its end starts the same clock.
    const live = (await teacher.agent.post('/v1/streams').send({ title: 'Open lecture' }).expect(201)).body as { id: string };
    await teacher.agent.post(`/v1/streams/${live.id}/start`).expect(200);
    await teacher.agent.post(`/v1/streams/${live.id}/end`).expect(200);
    expect([...media.fakeRecordings.values()].every((r) => r.stopped)).toBe(true);

    expect(await recordings.sweep(new Date(Date.now() + 47 * HOUR))).toEqual({ recordings: 0, streams: 0, meetings: 0 });
    const gone = await recordings.sweep(new Date(Date.now() + 49 * HOUR));
    expect(gone).toMatchObject({ recordings: 2, streams: 1, meetings: 1 });
    expect(await store.size(row.fileKey)).toBeNull();
    expect(await t.db.liveRecording.count()).toBe(0);
    // A file nobody has a record of does not stay either.
    await store.put('private/recordings/orphan.mp4', fixtures.mp4, 'video/mp4');
    await recordings.sweep(new Date(Date.now() + 60 * HOUR));
    expect(await store.size('private/recordings/orphan.mp4')).not.toBeNull();
    await recordings.sweep(new Date(Date.now() + 80 * HOUR));
    expect(await store.size('private/recordings/orphan.mp4')).toBeNull();
    await rector.agent.get(`/v1/recordings/${rec.token}`).expect(404);
  });

  it('sells a video: pay first, then watch', async () => {
    const author = await t.signUp(['create'], { displayName: 'Author' });
    const buyer = await t.signUp();
    const free = await t.signUp();
    const post = async (p: Person, extra: object) => {
      const { id } = await upload(p, 'video', fixtures.mp4, 'a.mp4');
      return p.agent.post('/v1/videos').send({ uploadId: id, title: 'Trading basics', ...extra });
    };

    // Without Pro nobody publishes, paid or free.
    for (const extra of [{ priceMinor: '1000' }, {}]) {
      const refused = await post(free, extra);
      expect([refused.status, refused.body.error.code]).toEqual([403, 'PLAN_UPGRADE_REQUIRED']);
    }
    const open = (await post(author, {})).body as { id: string };
    await t.http.get(`/v1/videos/${open.id}/stream`).set(PLAYER).expect(206);

    const paid = (await post(author, { priceMinor: '2500000', currency: 'UZS' })).body as { id: string };
    const page = (await buyer.agent.get(`/v1/videos/${paid.id}`).expect(200)).body as { locked: boolean; product: { priceFromMinor: string; variants: { id: string }[] } };
    expect(page).toMatchObject({ locked: true, product: { priceFromMinor: '2500000', currency: 'UZS' } });
    const blocked = await buyer.agent.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(403);
    expect(blocked.body.error.code).toBe('VIDEO_REQUIRES_PURCHASE');
    await t.http.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(403);
    await author.agent.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(206);

    await buyer.agent.post('/v1/cart/items').send({ variantId: page.product.variants[0]!.id, quantity: 1 }).expect(201);
    const order = (await buyer.agent.post('/v1/checkout').send({ idempotencyKey: t.unique('video') }).expect(201)).body as { payment: { paymentId: string } };
    await buyer.agent.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(403);
    await buyer.agent.post(`/v1/payments/${order.payment.paymentId}/simulate`).send({ outcome: 'success' }).expect(200);
    await buyer.agent.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(206);
    expect((await buyer.agent.get(`/v1/videos/${paid.id}`)).body.locked).toBe(false);

    // Someone has paid: it cannot simply vanish. Its price can change, and it can become free.
    await author.agent.delete(`/v1/videos/${paid.id}`).expect(409);
    await author.agent.patch(`/v1/videos/${paid.id}`).send({ priceMinor: '3000000' }).expect(200);
    expect((await free.agent.get(`/v1/videos/${paid.id}`)).body.product.priceFromMinor).toBe('3000000');
    await author.agent.patch(`/v1/videos/${paid.id}`).send({ priceMinor: null }).expect(200);
    await free.agent.get(`/v1/videos/${paid.id}/stream`).set(PLAYER).expect(206);
  });

  it('opens the tools with Pro and closes them again the moment it ends', async () => {
    const p = await t.signUp(['sell']);
    const file = await upload(p, 'video', fixtures.mp4, 'c.mp4');
    const video = (await p.agent.post('/v1/videos').send({ uploadId: file.id, title: t.unique('Month of work') }).expect(201)).body as { id: string };
    await p.agent.post('/v1/seller/stores').send({ name: t.unique('Shop'), currency: 'UZS' }).expect(201);

    await t.db.subscription.updateMany({ where: { userId: p.id }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    expect((await p.agent.get('/v1/me').expect(200)).body).toMatchObject({ pro: false, permissions: ['marketplace.buy'] });
    const again = await upload(p, 'video', fixtures.mp4, 'd.mp4');
    await p.agent.post('/v1/videos').send({ uploadId: again.id, title: 'Too late' }).expect(403);
    await p.agent.post('/v1/seller/stores').send({ name: 'Second', currency: 'UZS' }).expect(403);
    await p.agent.post('/v1/ads').send({ placement: 'MARKETPLACE_TOP', title: 'Promo', currency: 'USD', budgetMinor: '5000' }).expect(403);
    await p.agent.post('/v1/affiliates').send({ productId: 'any' }).expect(403);
    // A viewer again: they watch, and what they published is still there; commenting waits for Pro.
    await p.agent.get(`/v1/videos/${video.id}/stream`).set(PLAYER).expect(206);
    await p.agent.post(`/v1/videos/${video.id}/comments`).send({ body: 'Salom' }).expect(403);

    await t.givePro(p.id);
    await p.agent.post('/v1/videos').send({ uploadId: again.id, title: 'Back to work' }).expect(201);
  });

  it('finds a public video in the search, and lets a viewer write to its owner', async () => {
    const channel = t.unique('Kanal');
    const owner = await t.signUp(['create'], { displayName: channel });
    const viewer = await t.signUp();
    const other = await t.signUp();
    const free = await t.signUp();
    await t.givePro(viewer.id);
    await t.givePro(other.id);
    const title = t.unique('Algebra darsi');
    const post = async (extra: object) => {
      const { id } = await upload(owner, 'video', fixtures.mp4, 'e.mp4');
      return (await owner.agent.post('/v1/videos').send({ uploadId: id, title, ...extra }).expect(201)).body as { id: string };
    };
    const video = await post({});
    await post({ visibility: 'UNLISTED' });
    for (const q of [title.toLowerCase(), channel]) {
      const { videos } = (await t.http.get('/v1/search').query({ q }).expect(200)).body as { videos: object[] };
      expect(videos).toEqual([{ id: video.id, title, channel }]);
      expect((await t.http.get('/v1/videos').query({ q }).expect(200)).body.items.map((v: { id: string }) => v.id)).toEqual([video.id]);
    }

    const write = (p: Person, body: string) => p.agent.post(`/v1/videos/${video.id}/message`).send({ body });
    await t.http.post(`/v1/videos/${video.id}/message`).send({ body: 'Salom' }).expect(401);
    await write(owner, 'Salom').expect(400);
    // Writing to people is a Pro tool: a free account only looks and buys.
    await write(free, 'Salom').expect(403);
    const first = (await write(viewer, 'Salom, savolim bor').expect(201)).body as { id: string };
    expect((await write(viewer, 'Yana bir savol').expect(201)).body.id).toBe(first.id);
    const thread = (await owner.agent.get(`/v1/conversations/${first.id}`).expect(200)).body as { subject: string; messages: { body: string }[] };
    expect([thread.subject, thread.messages.map((m) => m.body)]).toEqual([title, ['Salom, savolim bor', 'Yana bir savol']]);
    await owner.agent.post(`/v1/conversations/${first.id}/messages`).send({ body: 'Marhamat' }).expect(201);
    // Private: each viewer has their own thread, and nobody else opens it.
    expect((await write(other, 'Salom').expect(201)).body.id).not.toBe(first.id);
    await other.agent.get(`/v1/conversations/${first.id}`).expect(404);

    await owner.agent.post(`/v1/blocks/${viewer.id}`).expect(200);
    expect((await write(viewer, 'Hali ham?').expect(403)).body.error.code).toBe('CANNOT_MESSAGE');
  });

  it('keeps video, chat and broadcasts inside the apps when the founder says so', async () => {
    const author = await t.signUp(['create']);
    const file = await upload(author, 'video', fixtures.mp4, 'b.mp4');
    const video = (await author.agent.post('/v1/videos').send({ uploadId: file.id, title: 'App only' }).expect(201)).body as { id: string };
    const admin = await t.signUp();
    await t.makeStaff(admin.id, 'super_admin');
    const set = (p: Person, key: string, value: unknown) => p.agent.put(`/v1/admin/settings/${key}`).send({ value, confirm: true });
    await set(admin, SETTING_KEYS.appOnly, true).expect(403);
    await set(founder, SETTING_KEYS.appOnly, 'yes').expect(400);
    await set(founder, SETTING_KEYS.appOnly, true).expect(200);
    try {
      const stream = `/v1/videos/${video.id}/stream`;
      expect((await t.http.get('/v1/health/meta').expect(200)).body.appOnly).toEqual({ content: true, meetings: false });
      expect((await author.agent.get(stream).set(PLAYER).expect(403)).body.error.code).toBe('APP_REQUIRED');
      await author.agent.get(stream).set({ ...PLAYER, 'user-agent': 'Mozilla/5.0 FAITHApp/1.5.0 (Windows)' }).expect(206);
      await t.http.get(stream).set({ ...PLAYER, cookie: 'faith_app=android' }).expect(206);
      await founder.agent.get(stream).set(PLAYER).expect(206);
      await author.agent.post('/v1/streams').send({ title: 'Live' }).expect(403);
      // The page itself and meetings by link stay open to browsers.
      await author.agent.get(`/v1/videos/${video.id}`).expect(200);
      await author.agent.post('/v1/meetings').send({ title: 'Call' }).expect(201);
      await set(founder, SETTING_KEYS.appOnlyMeetings, true).expect(200);
      await author.agent.post('/v1/meetings').send({ title: 'Call' }).expect(403);
    } finally {
      const settings = t.app.get(SettingsService);
      await settings.set(SETTING_KEYS.appOnly, false, founder.id);
      await settings.set(SETTING_KEYS.appOnlyMeetings, false, founder.id);
    }
  });

  it('gives no verified mark for only buying', async () => {
    const buyer = await t.signUp();
    await buyer.agent.post('/v1/billing/upgrade').send({ interval: 'MONTHLY', badgeKind: 'customer', idempotencyKey: t.unique('pro') }).expect(422);
  });
});
