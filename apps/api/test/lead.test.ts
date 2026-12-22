import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/core/env';
import { TestApp } from './harness';

/** A request from the About page reaches the founder's lead inbox with only what it takes. */
describe('lead form', () => {
  const t = new TestApp();
  const got: unknown[] = [];
  let answer = 201;
  const inbox = createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => { got.push(JSON.parse(raw)); res.writeHead(answer, { 'content-type': 'application/json' }).end('{}'); });
  });
  beforeAll(async () => {
    await t.start();
    await new Promise<void>((ok) => inbox.listen(0, '127.0.0.1', ok));
  });
  afterAll(async () => {
    env.LEAD_URL = '';
    inbox.close();
    await t.stop();
  });

  it('passes name and number on, refuses a number the inbox would not take, and says when it failed', async () => {
    const send = (body: object) => t.http.post('/v1/contact/lead').send(body);
    await send({ firstName: 'Ali', phone: '+998 90 123 45 67' }).expect(503);
    env.LEAD_URL = `http://127.0.0.1:${(inbox.address() as AddressInfo).port}/leads`;

    await send({ firstName: 'Ali', lastName: 'Valiyev', phone: '+998 (90) 123-45-67', email: 'x@y.z' }).expect(200);
    expect(got).toEqual([{ phone: '+998901234567', firstName: 'Ali', lastName: 'Valiyev' }]);
    await send({ firstName: 'Ali', phone: '+7 900 123 45 67' }).expect(422);
    await send({ phone: '+998901234567' }).expect(422);

    answer = 500;
    expect((await send({ firstName: 'Ali', phone: '+998901234567' }).expect(502)).body.error.code).toBe('LEAD_NOT_SENT');
  });
});
