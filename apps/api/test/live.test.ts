import type { AddressInfo } from 'node:net';
import { TokenVerifier } from 'livekit-server-sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MediaService } from '../src/core/media.service';
import { TestApp } from './harness';

const t = new TestApp({ pro: true });
let socketUrl = '';
const WEB = 'http://localhost:3000';
const verifier = new TokenVerifier('fake-media-key', 'fake-media-secret-for-tests-only-0123456789');

beforeAll(async () => {
  await t.start();
  await t.app.listen(0, '127.0.0.1');
  const { port } = t.app.getHttpServer().address() as AddressInfo;
  socketUrl = `ws://127.0.0.1:${port}/v1/realtime`;
});
afterAll(() => t.stop());

type User = Awaited<ReturnType<TestApp['signUp']>>;
type Msg = Record<string, any>;

async function waitFor(inbox: Msg[], pred: (m: Msg) => boolean, ms = 4000): Promise<Msg> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = inbox.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`timed out; got ${JSON.stringify(inbox.slice(-5))}`);
}

/** Opens the live socket the way the web app does: a ticket through the API, then `auth`. */
async function connect(user?: User, origin = WEB) {
  const http = user ? user.agent : t.http;
  const { ticket, url } = (await http.post('/v1/realtime/ticket').expect(200)).body as { ticket: string; url: string };
  expect(url).toMatch(/^wss?:\/\/.+\/v1\/realtime$/);
  const ws = new WebSocket(socketUrl, { headers: { origin } });
  const inbox: Msg[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d.toString()) as Msg));
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.send(JSON.stringify({ t: 'auth', ticket }));
  await waitFor(inbox, (m) => m.t === 'ready');
  const sub = async (topic: string) => {
    ws.send(JSON.stringify({ t: 'sub', topic }));
    return (await waitFor(inbox, (m) => (m.t === 'subbed' || m.t === 'denied') && m.topic === topic)).t as string;
  };
  return { ws, inbox, sub, send: (m: Msg) => ws.send(JSON.stringify(m)), close: () => ws.close() };
}

async function claims(token: string) {
  return verifier.verify(token);
}

async function privateCommunity(owner: User, member?: User) {
  const c = (await owner.agent.post('/v1/communities').send({ name: t.unique('VIP room'), description: 'Members', visibility: 'PRIVATE' }).expect(201)).body;
  if (member) await t.db.communityMember.create({ data: { communityId: c.id, userId: member.id } });
  const space = (await owner.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body;
  return { c, space, chat: space.channels.find((x: Msg) => x.kind === 'CHAT'), voice: space.channels.find((x: Msg) => x.kind === 'VOICE') };
}

describe('community spaces: chat channels and voice rooms', () => {
  it('starts every community with a chat channel and a voice room, named in the owner language', async () => {
    const owner = await t.signUp(['create']);
    const { space } = await privateCommunity(owner);
    expect(space.me).toMatchObject({ member: true, moderator: true, canRead: true });
    expect(space.channels.map((c: Msg) => c.kind).sort()).toEqual(['CHAT', 'VOICE']);
    expect(space.channels.find((c: Msg) => c.kind === 'CHAT').name).toBe('umumiy');
  });

  it('keeps a private chat to members, and only moderators manage channels', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover']);
    const outsider = await t.signUp(['discover']);
    const { c, chat } = await privateCommunity(owner, member);

    const out = (await outsider.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body;
    expect(out.me.canRead).toBe(false);
    expect(out.channels).toHaveLength(0);
    await outsider.agent.get(`/v1/channels/${chat.id}/messages`).expect(403);
    await outsider.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: 'hi' }).expect(403);
    await t.http.get(`/v1/channels/${chat.id}/messages`).expect(401);

    await member.agent.post(`/v1/communities/${c.id}/channels`).send({ name: 'signals' }).expect(403);
    const made = (await owner.agent.post(`/v1/communities/${c.id}/channels`).send({ name: 'signals', kind: 'CHAT', topic: 'Daily setups' }).expect(201)).body;
    expect(made).toMatchObject({ name: 'signals', kind: 'CHAT', topic: 'Daily setups' });
    await owner.agent.delete(`/v1/channels/${made.id}`).expect(200);
    // The last chat channel stays.
    await owner.agent.delete(`/v1/channels/${chat.id}`).expect(409);
  });

  it('sends, replies, edits, reacts and removes, with the author and moderators in charge', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover'], { displayName: 'Aziza' });
    const other = await t.signUp(['discover']);
    const { c, chat } = await privateCommunity(owner, member);
    await t.db.communityMember.create({ data: { communityId: c.id, userId: other.id } });

    const first = (await member.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: '  Salom!\u0007  ' }).expect(201)).body;
    expect(first).toMatchObject({ body: 'Salom!', author: { name: 'Aziza' }, reactions: [] });
    const reply = (await owner.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: 'Xush kelibsiz', replyToId: first.id }).expect(201)).body;
    expect(reply.replyTo).toMatchObject({ id: first.id, body: 'Salom!', deleted: false });

    await other.agent.patch(`/v1/channel-messages/${first.id}`).send({ body: 'hacked' }).expect(403);
    const edited = (await member.agent.patch(`/v1/channel-messages/${first.id}`).send({ body: 'Salom hammaga!' }).expect(200)).body;
    expect(edited.editedAt).toBeTruthy();

    const r1 = (await other.agent.put(`/v1/channel-messages/${first.id}/reactions`).send({ emoji: '🔥' }).expect(200)).body;
    expect(r1.reactions).toEqual([{ emoji: '🔥', count: 1, users: [other.id] }]);
    const r2 = (await other.agent.put(`/v1/channel-messages/${first.id}/reactions`).send({ emoji: '🔥' }).expect(200)).body;
    expect(r2.reactions).toEqual([]);
    await other.agent.put(`/v1/channel-messages/${first.id}/reactions`).send({ emoji: '💩' }).expect(400);

    await other.agent.delete(`/v1/channel-messages/${first.id}`).expect(403);
    await owner.agent.delete(`/v1/channel-messages/${first.id}`).expect(200);
    const page = (await member.agent.get(`/v1/channels/${chat.id}/messages`).expect(200)).body;
    expect(page.messages.map((m: Msg) => m.id)).toEqual([reply.id]);
    expect(page.messages[0].replyTo).toMatchObject({ deleted: true, body: '' });
  });

  it('marks channels unread until read, pages through history, and slows down floods', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover']);
    const { c, chat } = await privateCommunity(owner, member);
    for (let i = 0; i < 5; i += 1) await owner.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: `m${i}` }).expect(201);
    await owner.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: 'too fast' }).expect(429);

    let space = (await member.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body;
    expect(space.channels.find((x: Msg) => x.id === chat.id).unread).toBe(true);
    await member.agent.post(`/v1/channels/${chat.id}/read`).expect(200);
    space = (await member.agent.get(`/v1/spaces/${c.slug}`).expect(200)).body;
    expect(space.channels.find((x: Msg) => x.id === chat.id).unread).toBe(false);

    const all = (await member.agent.get(`/v1/channels/${chat.id}/messages`).expect(200)).body;
    expect(all.messages.map((m: Msg) => m.body)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    const older = (await member.agent.get(`/v1/channels/${chat.id}/messages?before=${all.messages[2].id}`).expect(200)).body;
    expect(older.messages.map((m: Msg) => m.body)).toEqual(['m0', 'm1']);
  });

  it('gives members a voice room pass and moderators the power to remove someone from it', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover'], { displayName: 'Bekzod' });
    const outsider = await t.signUp(['discover']);
    const { voice, chat } = await privateCommunity(owner, member);
    const pass = (await member.agent.post(`/v1/channels/${voice.id}/voice`).expect(200)).body;
    expect(pass.url).toBe('wss://media.fake.invalid');
    const grant = await claims(pass.token);
    expect(grant.sub).toBe(member.id);
    expect(grant.name).toBe('Bekzod');
    expect(grant.video).toMatchObject({ room: `vc_${voice.id}`, roomJoin: true, canPublish: true, canSubscribe: true });
    expect(grant.video?.canUpdateOwnMetadata).toBe(false);
    expect(JSON.parse(grant.metadata!)).toMatchObject({ role: 'member' });
    await outsider.agent.post(`/v1/channels/${voice.id}/voice`).expect(403);
    await member.agent.post(`/v1/channels/${chat.id}/voice`).expect(400);

    await member.agent.post(`/v1/channels/${voice.id}/voice/kick`).send({ userId: owner.id }).expect(403);
    await owner.agent.post(`/v1/channels/${voice.id}/voice/kick`).send({ userId: member.id }).expect(200);
    const media = t.app.get(MediaService);
    expect(media.fakeCalls).toContainEqual({ op: 'remove', room: `vc_${voice.id}`, identity: member.id });
  });
});

describe('the live socket', () => {
  it('pushes new messages, typing and presence to people with the channel open, and nobody else', async () => {
    const owner = await t.signUp(['create'], { displayName: 'Owner' });
    const member = await t.signUp(['discover'], { displayName: 'Dilnoza' });
    const outsider = await t.signUp(['discover']);
    const { c, chat } = await privateCommunity(owner, member);

    const a = await connect(owner);
    const b = await connect(member);
    const x = await connect(outsider);
    expect(await a.sub(`channel:${chat.id}`)).toBe('subbed');
    expect(await a.sub(`community:${c.id}`)).toBe('subbed');
    expect(await b.sub(`community:${c.id}`)).toBe('subbed');
    expect(await x.sub(`channel:${chat.id}`)).toBe('denied');
    expect(await x.sub(`community:${c.id}`)).toBe('denied');
    expect(await x.sub(`user:${owner.id}`)).toBe('denied');
    expect(await x.sub('nonsense')).toBe('denied');

    await waitFor(a.inbox, (m) => m.type === 'presence.join' && m.data.id === member.id);
    const snap = await waitFor(b.inbox, (m) => m.type === 'presence.snapshot');
    expect(snap.data.online.map((p: Msg) => p.id).sort()).toEqual([owner.id, member.id].sort());

    expect(await b.sub(`channel:${chat.id}`)).toBe('subbed');
    b.send({ t: 'typing', topic: `channel:${chat.id}` });
    const typing = await waitFor(a.inbox, (m) => m.type === 'typing');
    expect(typing.data).toEqual({ id: member.id, name: 'Dilnoza' });

    await member.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: 'Live!' }).expect(201);
    const got = await waitFor(a.inbox, (m) => m.type === 'message.new');
    expect(got.data).toMatchObject({ body: 'Live!', author: { id: member.id } });
    await waitFor(a.inbox, (m) => m.type === 'channel.activity' && m.data.channelId === chat.id);
    expect(x.inbox.some((m) => m.type === 'message.new')).toBe(false);

    b.close();
    await waitFor(a.inbox, (m) => m.type === 'presence.leave' && m.data.id === member.id);
    a.close();
    x.close();
  });

  it('shows who sits in which voice room, for members only', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover'], { displayName: 'Jasur' });
    const { c, voice } = await privateCommunity(owner, member);
    const a = await connect(owner);
    const b = await connect(member);
    await a.sub(`community:${c.id}`);
    await b.sub(`community:${c.id}`);
    b.send({ t: 'voice', channelId: voice.id });
    const state = await waitFor(a.inbox, (m) => m.type === 'voice.state' && (m.data[voice.id] ?? []).length === 1);
    expect(state.data[voice.id]).toEqual([{ id: member.id, name: 'Jasur' }]);
    b.close();
    await waitFor(a.inbox, (m) => m.type === 'voice.state' && !m.data[voice.id]);
    a.close();
  });

  it('closes a banned member out of the community at once', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover']);
    const { c, chat } = await privateCommunity(owner, member);
    const b = await connect(member);
    expect(await b.sub(`channel:${chat.id}`)).toBe('subbed');
    await owner.agent.patch(`/v1/communities/${c.id}/members/${member.id}`).send({ status: 'BANNED' }).expect(200);
    await waitFor(b.inbox, (m) => m.t === 'revoked' && m.topic === `channel:${chat.id}`);
    await owner.agent.post(`/v1/channels/${chat.id}/messages`).send({ body: 'after the ban' }).expect(201);
    await new Promise((r) => setTimeout(r, 150));
    expect(b.inbox.some((m) => m.type === 'message.new')).toBe(false);
    b.close();
  });

  it('refuses other sites, forged tickets and people who are not signed in', async () => {
    const owner = await t.signUp(['create']);
    await expect(connect(owner, 'https://evil.example')).rejects.toThrow();

    const forged = new WebSocket(socketUrl, { headers: { origin: WEB } });
    const closed = new Promise<number>((res) => forged.once('close', (code) => res(code)));
    await new Promise((res) => forged.once('open', res));
    forged.send(JSON.stringify({ t: 'auth', ticket: 'eyJ1IjoieCJ9.bad' }));
    expect(await closed).toBe(4001);

    // A ticket opens one socket; a copy of it opens nothing.
    const { ticket } = (await owner.agent.post('/v1/realtime/ticket').expect(200)).body as { ticket: string };
    const open = async () => {
      const ws = new WebSocket(socketUrl, { headers: { origin: WEB } });
      const inbox: Msg[] = [];
      ws.on('message', (d) => inbox.push(JSON.parse(d.toString()) as Msg));
      const shut = new Promise<number>((res) => ws.once('close', (code) => res(code)));
      await new Promise((res) => ws.once('open', res));
      ws.send(JSON.stringify({ t: 'auth', ticket }));
      return { ws, inbox, shut };
    };
    const first = await open();
    await waitFor(first.inbox, (m) => m.t === 'ready');
    const replay = await open();
    expect(await replay.shut).toBe(4001);
    first.ws.close();

    const anon = await connect();
    expect(await anon.sub(`user:${owner.id}`)).toBe('denied');
    anon.close();
  });

  it('delivers direct messages live and starts a private call from a conversation', async () => {
    const a = await t.signUp(['create'], { displayName: 'Ali' });
    const b = await t.signUp(['discover'], { displayName: 'Vali' });
    const conv = (await a.agent.post('/v1/conversations').send({ recipientId: b.id, subject: 'Hello', body: 'First' }).expect(201)).body;
    const sb = await connect(b);
    expect(await sb.sub(`conv:${conv.id}`)).toBe('subbed');
    await a.agent.post(`/v1/conversations/${conv.id}/messages`).send({ body: 'Live DM' }).expect(201);
    expect((await waitFor(sb.inbox, (m) => m.type === 'dm.new')).data).toMatchObject({ body: 'Live DM', sender: { id: a.id } });
    expect((await waitFor(sb.inbox, (m) => m.type === 'dm.notify' && m.data.conversationId === conv.id)).data).toMatchObject({ from: 'Ali', preview: 'Live DM' });

    const stranger = await t.signUp(['discover']);
    await stranger.agent.post(`/v1/conversations/${conv.id}/call`).expect(404);
    const { code } = (await a.agent.post(`/v1/conversations/${conv.id}/call`).expect(200)).body;
    expect((await waitFor(sb.inbox, (m) => m.type === 'dm.new' && m.data.body === `[[call:${code}]]`)).data.body).toContain(code);
    // The other participant walks straight in; a stranger with the link waits; a guest is refused.
    expect((await b.agent.post(`/v1/meetings/${code}/join`).send({}).expect(200)).body.status).toBe('ready');
    expect((await stranger.agent.post(`/v1/meetings/${code}/join`).send({}).expect(200)).body.status).toBe('waiting');
    await t.http.post(`/v1/meetings/${code}/join`).send({ name: 'Guest' }).expect(401);
    sb.close();
  });
});

describe('meetings', () => {
  it('lets guests in by link with a name, and signed-in people under their own name', async () => {
    const host = await t.signUp(['discover'], { displayName: 'Host Person' });
    const m = (await host.agent.post('/v1/meetings').send({ title: 'Weekly sync' }).expect(201)).body;
    expect(m.code).toMatch(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
    expect(m).toMatchObject({ title: 'Weekly sync', role: 'host', allowGuests: true, waitingRoom: false, media: true });

    const info = (await t.http.get(`/v1/meetings/${m.code}`).expect(200)).body;
    expect(info).toMatchObject({ title: 'Weekly sync', host: { name: 'Host Person' }, role: null });
    await t.http.get('/v1/meetings/not-a-code').expect(404);

    await t.http.post(`/v1/meetings/${m.code}/join`).send({}).expect(400);
    const guest = (await t.http.post(`/v1/meetings/${m.code}/join`).send({ name: '  Mehmon\n Ali  ' }).expect(200)).body;
    expect(guest).toMatchObject({ status: 'ready', role: 'guest', url: 'wss://media.fake.invalid' });
    const g = await claims(guest.token);
    expect(g.name).toBe('Mehmon Ali');
    expect(g.sub).toMatch(/^guest_/);
    expect(g.video).toMatchObject({ room: expect.stringMatching(/^mt_/), canPublish: true, canPublishData: true, canUpdateOwnMetadata: false });

    const hostJoin = (await host.agent.post(`/v1/meetings/${m.code}/join`).send({ name: 'Ignored' }).expect(200)).body;
    const h = await claims(hostJoin.token);
    expect(h).toMatchObject({ sub: host.id, name: 'Host Person' });
    expect(JSON.parse(h.metadata!)).toEqual({ role: 'host' });

    const listed = (await host.agent.get('/v1/meetings').expect(200)).body;
    expect(listed.some((x: Msg) => x.code === m.code && x.startedAt)).toBe(true);
  });

  it('holds people in the waiting room until the host decides, and only the waiting browser learns the answer', async () => {
    const host = await t.signUp(['discover']);
    const m = (await host.agent.post('/v1/meetings').send({ title: 'Interview', waitingRoom: true }).expect(201)).body;
    const hostSocket = await connect(host);

    const knock = (await t.http.post(`/v1/meetings/${m.code}/join`).send({ name: 'Candidate' }).expect(200)).body;
    expect(knock).toMatchObject({ status: 'waiting' });
    expect(knock.token).toBeUndefined();
    expect((await waitFor(hostSocket.inbox, (x) => x.type === 'meeting.knock')).data).toMatchObject({ code: m.code, name: 'Candidate' });

    await t.http.get(`/v1/meetings/${m.code}/knocks/${knock.knockId}?secret=wrong`).expect(404);
    expect((await t.http.get(`/v1/meetings/${m.code}/knocks/${knock.knockId}?secret=${knock.secret}`).expect(200)).body).toEqual({ status: 'waiting' });

    const stranger = await t.signUp(['discover']);
    await stranger.agent.get(`/v1/meetings/${m.code}/knocks`).expect(403);
    await stranger.agent.post(`/v1/meetings/${m.code}/knocks/${knock.knockId}`).send({ admit: true }).expect(403);
    const waiting = (await host.agent.get(`/v1/meetings/${m.code}/knocks`).expect(200)).body;
    expect(waiting.map((k: Msg) => k.name)).toEqual(['Candidate']);

    await host.agent.post(`/v1/meetings/${m.code}/knocks/${knock.knockId}`).send({ admit: true }).expect(200);
    const admitted = (await t.http.get(`/v1/meetings/${m.code}/knocks/${knock.knockId}?secret=${knock.secret}`).expect(200)).body;
    expect(admitted.status).toBe('ready');
    expect((await claims(admitted.token)).name).toBe('Candidate');

    const second = (await t.http.post(`/v1/meetings/${m.code}/join`).send({ name: 'Spammer' }).expect(200)).body;
    await host.agent.post(`/v1/meetings/${m.code}/knocks/${second.knockId}`).send({ admit: false }).expect(200);
    expect((await t.http.get(`/v1/meetings/${m.code}/knocks/${second.knockId}?secret=${second.secret}`).expect(200)).body).toEqual({ status: 'denied' });
    hostSocket.close();
  });

  it('gives the host mute, remove, lock and end', async () => {
    const host = await t.signUp(['discover']);
    const other = await t.signUp(['discover']);
    const m = (await host.agent.post('/v1/meetings').send({ title: 'Town hall' }).expect(201)).body;
    const guest = (await t.http.post(`/v1/meetings/${m.code}/join`).send({ name: 'Loud guest' }).expect(200)).body;
    const media = t.app.get(MediaService);

    await other.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'mute', identity: guest.identity }).expect(403);
    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'mute', identity: guest.identity }).expect(200);
    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'remove', identity: guest.identity }).expect(200);
    expect(media.fakeCalls.filter((c) => c.identity === guest.identity).map((c) => c.op)).toEqual(['mute', 'remove']);

    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'lock' }).expect(200);
    await other.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(403);
    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'unlock' }).expect(200);
    await other.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(200);

    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'cohost', identity: other.id }).expect(200);
    // A co-host moderates but cannot end the meeting for everyone.
    await other.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'lock' }).expect(200);
    await other.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'end' }).expect(403);
    await host.agent.post(`/v1/meetings/${m.code}/moderate`).send({ action: 'end' }).expect(200);
    await host.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(410);
  });

  it('keeps community meetings to members and refuses guests', async () => {
    const owner = await t.signUp(['create']);
    const member = await t.signUp(['discover']);
    const outsider = await t.signUp(['discover']);
    const { c } = await privateCommunity(owner, member);
    await member.agent.post('/v1/meetings').send({ title: 'Not mine', communityId: c.id }).expect(403);
    const m = (await owner.agent.post('/v1/meetings').send({ title: 'Members call', communityId: c.id, allowGuests: true }).expect(201)).body;
    expect(m.allowGuests).toBe(false);
    await member.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(200);
    await outsider.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(403);
    await t.http.post(`/v1/meetings/${m.code}/join`).send({ name: 'Guest' }).expect(401);
    expect((await member.agent.get('/v1/meetings').expect(200)).body.some((x: Msg) => x.code === m.code)).toBe(true);
  });
});

describe('live broadcasts', () => {
  it('keeps a VIP broadcast to members, notifies them when it starts, and gives viewers receive-only passes', async () => {
    const owner = await t.signUp(['create'], { displayName: 'Trader' });
    const member = await t.signUp(['discover']);
    const outsider = await t.signUp(['discover']);
    const { c } = await privateCommunity(owner, member);

    await member.agent.post('/v1/streams').send({ title: 'Nope' }).expect(403);
    const s = (await owner.agent.post('/v1/streams').send({ title: 'London open', communityId: c.id }).expect(201)).body;
    expect(s).toMatchObject({ status: 'SCHEDULED', community: { visibility: 'PRIVATE' } });

    expect((await outsider.agent.get(`/v1/streams/${s.id}`).expect(200)).body.access.allowed).toBe(false);
    expect((await t.http.get(`/v1/streams/${s.id}`).expect(200)).body.access.allowed).toBe(false);
    await member.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(409);
    await member.agent.post(`/v1/streams/${s.id}/start`).expect(403);

    const hostPass = (await owner.agent.post(`/v1/streams/${s.id}/host-token`).expect(200)).body;
    expect((await claims(hostPass.token)).video).toMatchObject({ room: `ls_${s.id}`, canPublish: true });

    const watcher = await connect(member);
    expect(await watcher.sub(`stream:${s.id}`)).toBe('subbed');
    const stranger = await connect(outsider);
    expect(await stranger.sub(`stream:${s.id}`)).toBe('denied');

    await owner.agent.post(`/v1/streams/${s.id}/start`).expect(200);
    await waitFor(watcher.inbox, (m) => m.type === 'stream.state' && m.data.status === 'LIVE');
    const note = await t.db.notification.findFirst({ where: { userId: member.id, kind: 'live.started' } });
    expect(note).toMatchObject({ href: `/live/${s.id}`, params: { title: 'London open', name: 'Trader' } });

    const pass = (await member.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(200)).body;
    const g = await claims(pass.token);
    expect(g.video).toMatchObject({ room: `ls_${s.id}`, canPublish: false, canPublishData: false, hidden: true });
    expect(g.sub).toMatch(/^viewer_/);
    await outsider.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(403);
    await t.http.post(`/v1/streams/${s.id}/viewer-token`).expect(401);

    await member.agent.post(`/v1/streams/${s.id}/chat`).send({ body: 'Salom!' }).expect(201);
    expect((await waitFor(watcher.inbox, (m) => m.type === 'chat.new')).data).toMatchObject({ body: 'Salom!' });
    await outsider.agent.post(`/v1/streams/${s.id}/chat`).send({ body: 'let me in' }).expect(403);
    watcher.send({ t: 'react', topic: `stream:${s.id}`, emoji: '🔥' });

    // On stage: the host invites, the viewer gets a pass that may publish.
    await owner.agent.post(`/v1/streams/${s.id}/stage`).send({ userId: outsider.id, on: true }).expect(403);
    await owner.agent.post(`/v1/streams/${s.id}/stage`).send({ userId: member.id, on: true }).expect(200);
    await waitFor(watcher.inbox, (m) => m.type === 'stage.invite');
    const staged = (await member.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(200)).body;
    expect(staged.onStage).toBe(true);
    expect((await claims(staged.token)).video).toMatchObject({ canPublish: true, hidden: false });
    expect((await claims(staged.token)).sub).toBe(member.id);
    // A guest steps down by themselves; nobody else but the host can move them.
    await outsider.agent.post(`/v1/streams/${s.id}/stage`).send({ userId: member.id, on: false }).expect(403);
    await member.agent.post(`/v1/streams/${s.id}/stage`).send({ userId: member.id, on: false }).expect(200);
    const back = (await member.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(200)).body;
    expect(back.onStage).toBe(false);
    expect((await claims(back.token)).video).toMatchObject({ canPublish: false, hidden: true });

    const ingest = (await owner.agent.post(`/v1/streams/${s.id}/ingest`).expect(200)).body;
    expect(ingest.streamKey).toBe(`key_ls_${s.id}`);
    const stored = await t.db.liveStream.findUniqueOrThrow({ where: { id: s.id } });
    expect(stored.streamKey).not.toContain(ingest.streamKey);
    await member.agent.post(`/v1/streams/${s.id}/ingest`).expect(403);

    await owner.agent.post(`/v1/streams/${s.id}/end`).expect(200);
    await waitFor(watcher.inbox, (m) => m.type === 'stream.state' && m.data.status === 'ENDED');
    await member.agent.post(`/v1/streams/${s.id}/viewer-token`).expect(409);
    watcher.close();
    stranger.close();
  });

  it('opens a public broadcast to everyone, signed in or not, with live viewer counts', async () => {
    const host = await t.signUp(['create']);
    const s = (await host.agent.post('/v1/streams').send({ title: 'Open lesson' }).expect(201)).body;
    await host.agent.post(`/v1/streams/${s.id}/start`).expect(200);
    // The host's own studio is on the topic too, and is not counted as watching.
    const studio = await connect(host);
    expect(await studio.sub(`stream:${s.id}`)).toBe('subbed');
    const anon = await connect();
    expect(await anon.sub(`stream:${s.id}`)).toBe('subbed');
    const viewers = await waitFor(anon.inbox, (m) => m.type === 'viewers');
    expect(viewers.data.count).toBe(1);
    studio.close();
    const pass = (await t.http.post(`/v1/streams/${s.id}/viewer-token`).expect(200)).body;
    expect((await claims(pass.token)).sub).toMatch(/^viewer_/);
    await t.http.post(`/v1/streams/${s.id}/chat`).send({ body: 'anon' }).expect(401);
    expect((await t.http.get('/v1/streams').expect(200)).body.some((x: Msg) => x.id === s.id && x.status === 'LIVE')).toBe(true);
    anon.close();
  });
});

describe('media server health', () => {
  it('reports whether the media server takes the keys, without ever slowing the health check', async () => {
    const health = (await t.http.get('/v1/health').expect(200)).body;
    expect(health.adapters).toMatchObject({ media: 'fake', mediaServer: 'ok' });

    const answer = (fail?: { status?: number; code?: string }) => {
      const svc = new MediaService();
      const listRooms = vi.fn(() => (fail ? Promise.reject(Object.assign(new Error('refused'), fail)) : Promise.resolve([])));
      Object.assign(svc, { provider: 'livekit', roomClient: { listRooms } });
      return { svc, listRooms };
    };
    const good = answer();
    expect(good.svc.check()).toBe('checking');
    await vi.waitFor(() => expect(good.svc.check()).toBe('ok'));
    good.svc.check();
    expect(good.listRooms).toHaveBeenCalledTimes(1); // answered from the last check, not asked again

    const wrongKeys = answer({ status: 401, code: 'unauthenticated' });
    wrongKeys.svc.check();
    await vi.waitFor(() => expect(wrongKeys.svc.check()).toBe('rejected'));

    const down = answer({ code: 'ECONNREFUSED' });
    down.svc.check();
    await vi.waitFor(() => expect(down.svc.check()).toBe('unreachable'));
  });
});

describe('ending and deleting meetings', () => {
  it('lets only the host delete a meeting, which closes its call and its link', async () => {
    const host = await t.signUp(['create']);
    const other = await t.signUp(['discover']);
    const m = (await host.agent.post('/v1/meetings').send({}).expect(201)).body;
    await host.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(200);
    await other.agent.delete(`/v1/meetings/${m.code}`).expect(403);
    const media = t.app.get(MediaService);
    const row = await t.db.meeting.findUniqueOrThrow({ where: { code: m.code } });
    await host.agent.delete(`/v1/meetings/${m.code}`).expect(200);
    expect(media.fakeCalls).toContainEqual(expect.objectContaining({ room: `mt_${row.id}` }));
    await t.http.get(`/v1/meetings/${m.code}`).expect(404);
    expect((await host.agent.get('/v1/meetings').expect(200)).body.some((x: Msg) => x.code === m.code)).toBe(false);
  });

  it('ends a started meeting once its call room is gone, and leaves a busy one alone', async () => {
    const host = await t.signUp(['create']);
    const empty = (await host.agent.post('/v1/meetings').send({}).expect(201)).body;
    const busy = (await host.agent.post('/v1/meetings').send({}).expect(201)).body;
    for (const m of [empty, busy]) await host.agent.post(`/v1/meetings/${m.code}/join`).send({}).expect(200);
    await t.db.meeting.updateMany({ where: { code: { in: [empty.code, busy.code] } }, data: { startedAt: new Date(Date.now() - 30 * 60_000) } });
    const busyRow = await t.db.meeting.findUniqueOrThrow({ where: { code: busy.code } });
    const media = t.app.get(MediaService);

    // The media server cannot be asked: nothing is ended by guesswork.
    const rooms = vi.spyOn(media, 'openRooms').mockResolvedValue(null);
    let list = (await host.agent.get('/v1/meetings').expect(200)).body as Msg[];
    expect(list.filter((x) => [empty.code, busy.code].includes(x.code)).every((x) => x.endedAt === null)).toBe(true);

    rooms.mockResolvedValue(new Set([`mt_${busyRow.id}`]));
    list = (await host.agent.get('/v1/meetings').expect(200)).body as Msg[];
    expect(list.find((x) => x.code === empty.code)!.endedAt).not.toBeNull();
    expect(list.find((x) => x.code === busy.code)!.endedAt).toBeNull();
    await host.agent.post(`/v1/meetings/${empty.code}/join`).send({}).expect(410);
    rooms.mockRestore();
  });
});
