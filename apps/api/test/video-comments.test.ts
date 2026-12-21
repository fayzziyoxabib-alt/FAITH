import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtures, TestApp } from './harness';

/** Comments under videos: who reads, who writes, who is told, and who takes a comment down. */
describe('video comments', () => {
  const t = new TestApp();
  beforeAll(async () => { await t.start(); });
  afterAll(async () => { await t.stop(); });

  type Person = Awaited<ReturnType<TestApp['signUp']>>;
  type C = { id: string; body: string; pinned: boolean; replies: number; parentId: string | null; mine: boolean; canDelete: boolean; author: { name: string | null; uploader: boolean; badge: string | null } };
  type Page = { items: C[]; next: string | null; total?: number; viewer: { signedIn: boolean; canComment: boolean; commentsOn: boolean; isOwner: boolean } };

  async function publish(owner: Person) {
    // Publishing is a Pro tool; commenting is not.
    await t.givePro(owner.id);
    const upload = (await owner.agent.post('/v1/uploads?purpose=video').attach('file', fixtures.mp4, 'clip.mp4').expect(201)).body as { id: string };
    return (await owner.agent.post('/v1/videos').send({ uploadId: upload.id, title: t.unique('Trading basics'), visibility: 'PUBLIC' }).expect(201)).body as { id: string };
  }
  const list = async (videoId: string, who?: Person, query = '') =>
    (await (who ? who.agent : t.http).get(`/v1/videos/${videoId}/comments${query}`).expect(200)).body as Page;

  it('lets viewers comment and reply in one thread, and tells the uploader and the person answered', async () => {
    const owner = await t.signUp([], { displayName: 'Kamola' });
    const viewer = await t.signUp([], { displayName: 'Jasur' });
    const other = await t.signUp([], { displayName: 'Nodir' });
    const video = await publish(owner);
    const say = (who: Person, body: string, parentId?: string) => who.agent.post(`/v1/videos/${video.id}/comments`).send({ body, parentId });

    // Anyone may read; only a signed-in person may write, and not an empty comment.
    expect(await list(video.id)).toMatchObject({ items: [], total: 0, next: null, viewer: { signedIn: false, canComment: false, commentsOn: true } });
    await t.http.post(`/v1/videos/${video.id}/comments`).send({ body: 'Salom' }).expect(401);
    await say(viewer, '   \n\n  ').expect(422);

    const first = (await say(viewer, 'Juda foydali video!\n\n\n\nRahmat\u202E').expect(201)).body as C;
    expect(first.body).toBe('Juda foydali video!\n\nRahmat');
    expect(first).toMatchObject({ mine: true, canDelete: true, parentId: null, replies: 0, author: { name: 'Jasur', uploader: false } });
    // A double click posts once.
    expect(((await say(viewer, 'Juda foydali video!\n\n\n\nRahmat\u202E').expect(201)).body as C).id).toBe(first.id);
    expect(await t.db.notification.count({ where: { userId: owner.id, kind: 'video.comment', href: `/videos/${video.id}#comment-${first.id}` } })).toBe(1);

    // The uploader answers; a reply to that reply stays in the same thread and tells the uploader.
    const reply = (await say(owner, 'Rahmat!', first.id).expect(201)).body as C;
    expect(reply).toMatchObject({ parentId: first.id, author: { uploader: true } });
    const nested = (await say(other, "Men ham qo'shilaman", reply.id).expect(201)).body as C;
    expect(nested.parentId).toBe(first.id);
    expect(await t.db.notification.count({ where: { userId: viewer.id, kind: 'video.reply' } })).toBe(1);
    expect(await t.db.notification.count({ where: { userId: owner.id, kind: 'video.reply' } })).toBe(1);
    // The uploader's own comment tells nobody.
    await say(owner, 'Savollar boʻlsa yozing').expect(201);
    expect(await t.db.notification.count({ where: { userId: owner.id, kind: 'video.comment' } })).toBe(1);

    const page = await list(video.id, other);
    expect(page.total).toBe(4);
    expect(page.items.map((c) => [c.body, c.replies])).toEqual([['Savollar boʻlsa yozing', 0], ['Juda foydali video!\n\nRahmat', 2]]);
    expect(page.items[1]).toMatchObject({ mine: false, canDelete: false });
    expect((await list(video.id, undefined, `?parent=${first.id}`)).items.map((c) => c.id)).toEqual([reply.id, nested.id]);
    // Replies to a comment of another video are refused.
    const elsewhere = await publish(other);
    await other.agent.post(`/v1/videos/${elsewhere.id}/comments`).send({ body: 'x', parentId: first.id }).expect(404);
  });

  it('pages through comments, and stops a flood', async () => {
    const owner = await t.signUp([], { displayName: 'Channel' });
    const fan = await t.signUp([], { displayName: 'Fan' });
    const video = await publish(owner);
    for (let i = 1; i <= 20; i++) await fan.agent.post(`/v1/videos/${video.id}/comments`).send({ body: `Comment ${i}` }).expect(201);
    // Twenty in ten minutes is the most one person may post.
    await fan.agent.post(`/v1/videos/${video.id}/comments`).send({ body: 'Comment 21' }).expect(429);
    await owner.agent.post(`/v1/videos/${video.id}/comments`).send({ body: 'From the channel' }).expect(201);

    const one = await list(video.id);
    expect(one.total).toBe(21);
    expect(one.items).toHaveLength(20);
    expect(one.items[0]!.body).toBe('From the channel');
    const two = await list(video.id, undefined, `?cursor=${one.next}`);
    expect(two.items.map((c) => c.body)).toEqual(['Comment 1']);
    expect(two.next).toBeNull();
  });

  it('lets the uploader pin and delete, a moderator take comments down, and comments be turned off', async () => {
    const owner = await t.signUp([], { displayName: 'Owner' });
    const a = await t.signUp([], { displayName: 'Aziza' });
    const b = await t.signUp([], { displayName: 'Bobur' });
    const mod = await t.signUp([], { displayName: 'Moderator' });
    await t.makeStaff(mod.id, 'moderator');
    const video = await publish(owner);
    const base = `/v1/videos/${video.id}/comments`;
    const say = async (who: Person, body: string, parentId?: string) => (await who.agent.post(base).send({ body, parentId }).expect(201)).body as C;
    const c1 = await say(a, 'first');
    const c2 = await say(b, 'second');
    const c3 = await say(a, 'third');

    // Only the uploader pins; the pinned comment comes first, and pinning another replaces it.
    await a.agent.post(`${base}/${c1.id}/pin`).send({ pinned: true }).expect(403);
    await owner.agent.post(`${base}/${c1.id}/pin`).send({ pinned: true }).expect(200);
    expect((await list(video.id)).items.map((c) => [c.body, c.pinned])).toEqual([['first', true], ['third', false], ['second', false]]);
    await owner.agent.post(`${base}/${c2.id}/pin`).send({ pinned: true }).expect(200);
    expect((await list(video.id)).items.map((c) => [c.body, c.pinned])).toEqual([['second', true], ['third', false], ['first', false]]);
    const r = await say(b, 'a reply', c3.id);
    await owner.agent.post(`${base}/${r.id}/pin`).send({ pinned: true }).expect(400);
    // The uploader and a moderator see a delete button on everything.
    expect((await list(video.id, owner)).items.every((c) => c.canDelete)).toBe(true);
    expect((await list(video.id, mod)).items.every((c) => c.canDelete)).toBe(true);

    // Someone else cannot delete; the author can; the uploader deletes anyone's, with its replies.
    await b.agent.delete(`${base}/${c1.id}`).expect(403);
    await a.agent.delete(`${base}/${c1.id}`).expect(200);
    expect(await t.db.videoComment.findUnique({ where: { id: c1.id } })).toBeNull();
    await owner.agent.delete(`${base}/${c3.id}`).expect(200);
    expect(await t.db.videoComment.count({ where: { id: { in: [c3.id, r.id] } } })).toBe(0);

    // A moderator takes one down, on the record.
    await mod.agent.delete(`${base}/${c2.id}`).expect(200);
    expect((await t.db.videoComment.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe('REMOVED');
    expect(await t.db.auditLog.count({ where: { action: 'video.comment_removed', resourceId: c2.id } })).toBe(1);
    expect((await list(video.id)).total).toBe(0);

    // Comments off: what is there stays readable, nothing new can be written.
    const kept = await say(b, 'still here');
    await owner.agent.patch(`/v1/videos/${video.id}`).send({ commentsOn: false }).expect(200);
    const err = await a.agent.post(base).send({ body: 'one more' }).expect(403);
    expect(err.body.error.code).toBe('COMMENTS_OFF');
    const page = await list(video.id, a);
    expect(page.viewer).toMatchObject({ signedIn: true, canComment: false, commentsOn: false });
    expect(page.items.map((c) => c.id)).toEqual([kept.id]);

    // A hidden video hides its comments from everyone but the uploader.
    await owner.agent.patch(`/v1/videos/${video.id}`).send({ commentsOn: true }).expect(200);
    await mod.agent.patch(`/v1/admin/videos/${video.id}`).send({ status: 'HIDDEN' }).expect(200);
    await a.agent.get(base).expect(404);
    expect((await list(video.id, owner)).items).toHaveLength(1);
    await owner.agent.post(base).send({ body: 'hello?' }).expect(409);
  });
});
