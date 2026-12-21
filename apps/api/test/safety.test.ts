import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestApp } from './harness';

const t = new TestApp({ pro: true });
beforeAll(async () => { await t.start(); });
afterAll(() => t.stop());

type User = Awaited<ReturnType<TestApp['signUp']>>;

/** An open community with one chat channel, both people in it. */
async function room(owner: User, member: User) {
  const c = (await owner.agent.post('/v1/communities').send({ name: t.unique('Open room'), description: 'Hello', visibility: 'PUBLIC' }).expect(201)).body;
  await member.agent.post(`/v1/communities/${c.slug}/join`).expect(201);
  const space = (await owner.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body;
  return { slug: c.slug as string, chat: space.channels.find((x: { kind: string }) => x.kind === 'CHAT').id as string };
}

describe('blocks', () => {
  it('hides what the blocked person writes from the blocker only, and stops messages both ways', async () => {
    const [owner, other] = [await t.signUp(['create']), await t.signUp()];
    const { slug, chat } = await room(owner, other);
    await other.agent.post(`/v1/channels/${chat}/messages`).send({ body: 'rude words' }).expect(201);
    await other.agent.post(`/v1/communities/${slug}/posts`).send({ title: 'Rude post', body: 'Rude body text' }).expect(201);
    const conv = (await other.agent.post('/v1/conversations').send({ recipientId: owner.id, subject: 'Hi', body: 'hello' }).expect(201)).body;

    await owner.agent.post(`/v1/blocks/${other.id}`).expect(200);
    await owner.agent.post(`/v1/blocks/${other.id}`).expect(200);
    expect((await owner.agent.get('/v1/blocks').expect(200)).body.map((b: { id: string }) => b.id)).toEqual([other.id]);

    expect((await owner.agent.get(`/v1/channels/${chat}/messages`).expect(200)).body.messages).toHaveLength(0);
    expect((await owner.agent.get(`/v1/communities/${slug}`).expect(200)).body.posts).toHaveLength(0);
    expect((await owner.agent.get('/v1/conversations').expect(200)).body).toHaveLength(0);
    expect((await other.agent.get(`/v1/channels/${chat}/messages`).expect(200)).body.messages).toHaveLength(1);

    const refused = await other.agent.post(`/v1/conversations/${conv.id}/messages`).send({ body: 'again' }).expect(403);
    expect(refused.body.error.code).toBe('CANNOT_MESSAGE');
    expect((await owner.agent.post(`/v1/conversations/${conv.id}/messages`).send({ body: 'x' }).expect(403)).body.error.code).toBe('YOU_BLOCKED_THEM');
    await other.agent.post('/v1/conversations').send({ recipientId: owner.id, subject: 'Hi', body: 'new one' }).expect(403);

    await owner.agent.delete(`/v1/blocks/${other.id}`).expect(200);
    expect((await owner.agent.get(`/v1/channels/${chat}/messages`).expect(200)).body.messages).toHaveLength(1);
    await owner.agent.post(`/v1/blocks/${owner.id}`).expect(400);
  });
});

describe('reports', () => {
  it('reach staff as one row, keep the words as reported, and take the content down', async () => {
    const [owner, other, third, staff] = [await t.signUp(['create']), await t.signUp(), await t.signUp(), await t.signUp()];
    await t.makeStaff(staff.id, 'super_admin');
    const { slug, chat } = await room(owner, other);
    await third.agent.post(`/v1/communities/${slug}/join`).expect(201);
    const msg = (await other.agent.post(`/v1/channels/${chat}/messages`).send({ body: 'buy fake money' }).expect(201)).body;
    const about = { kind: 'CHAT_MESSAGE', targetId: msg.id, reason: 'SCAM' };
    await owner.agent.post('/v1/reports').send(about).expect(200);
    await owner.agent.post('/v1/reports').send({ ...about, note: 'second thoughts' }).expect(200);
    await third.agent.post('/v1/reports').send({ ...about, reason: 'SPAM' }).expect(200);
    await other.agent.post('/v1/reports').send(about).expect(400);
    await owner.agent.post('/v1/reports').send({ ...about, targetId: 'nope' }).expect(404);
    await owner.agent.post('/v1/reports').send({ ...about, reason: 'BORED' }).expect(422);
    await other.agent.patch(`/v1/channel-messages/${msg.id}`).send({ body: 'nothing here' }).expect(200);

    await other.agent.get('/v1/admin/reports').expect(403);
    const mine = () => staff.agent.get('/v1/admin/reports').expect(200).then((r) => r.body.filter((x: { targetId: string }) => x.targetId === msg.id));
    const [row] = await mine();
    expect(row).toMatchObject({ kind: 'CHAT_MESSAGE', excerpt: 'buy fake money', count: 2, notes: ['second thoughts'] });
    expect(row.reasons.sort()).toEqual(['SCAM', 'SPAM']);

    await staff.agent.post(`/v1/admin/reports/${row.id}/decide`).send({ remove: true }).expect(200);
    expect(await mine()).toHaveLength(0);
    expect((await owner.agent.get(`/v1/channels/${chat}/messages`).expect(200)).body.messages).toHaveLength(0);
  });

  it('do not let an outsider report what they cannot read', async () => {
    const [owner, outsider] = [await t.signUp(['create']), await t.signUp()];
    const c = (await owner.agent.post('/v1/communities').send({ name: t.unique('VIP'), description: 'Members', visibility: 'PRIVATE' }).expect(201)).body;
    const chat = (await owner.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body.channels.find((x: { kind: string }) => x.kind === 'CHAT').id;
    const msg = (await owner.agent.post(`/v1/channels/${chat}/messages`).send({ body: 'private words' }).expect(201)).body;
    await outsider.agent.post('/v1/reports').send({ kind: 'CHAT_MESSAGE', targetId: msg.id, reason: 'ABUSE' }).expect(404);
  });
});

describe('deleting an account', () => {
  it('needs the password, and takes what the person wrote with it', async () => {
    const [owner, leaver] = [await t.signUp(['create']), await t.signUp()];
    const { chat } = await room(owner, leaver);
    await leaver.agent.post(`/v1/channels/${chat}/messages`).send({ body: 'my words' }).expect(201);
    await leaver.agent.post('/v1/auth/delete-account').send({ confirm: 'DELETE' }).expect(401);
    await leaver.agent.post('/v1/auth/delete-account').send({ confirm: 'DELETE', password: leaver.password }).expect(200);
    await leaver.agent.get('/v1/me').expect(401);
    expect((await owner.agent.get(`/v1/channels/${chat}/messages`).expect(200)).body.messages).toHaveLength(0);
  });

  it('works for an account made with Google after a fresh sign-in, and unlinks it', async () => {
    const u = await t.signUp();
    await t.db.user.update({ where: { id: u.id }, data: { passwordHash: null } });
    await t.db.account.create({ data: { userId: u.id, provider: 'google', providerAccountId: t.unique('sub') } });
    expect((await u.agent.get('/v1/me').expect(200)).body.hasPassword).toBe(false);
    await t.db.session.updateMany({ where: { userId: u.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    expect((await u.agent.post('/v1/auth/delete-account').send({ confirm: 'DELETE' }).expect(403)).body.error.code).toBe('REAUTH_REQUIRED');
    await t.db.session.updateMany({ where: { userId: u.id }, data: { createdAt: new Date() } });
    await u.agent.post('/v1/auth/delete-account').send({ confirm: 'DELETE' }).expect(200);
    expect(await t.db.account.count({ where: { userId: u.id } })).toBe(0);
  });
});
