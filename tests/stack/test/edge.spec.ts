import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGroup, upload } from '../../../apps/api/test/attacker/chats';
import { expectStatus } from '../../../apps/api/test/attacker/users';
import { codeOf } from '../../../apps/api/test/attacker/errors';
import { poll } from '../../../apps/api/test/attacker/poll';
import { env } from '../src/config/env';
import { recreate, waitForStack } from '../src/support/compose';
import { base, signIn } from '../src/support/people';
import { connect } from 'node:net';

describe('ST:upload-413', () => {
  it('accepts a file of exactly the limit and refuses one byte more, in the error shape', async () => {
    const alice = await signIn('alice');
    const exact = await upload(alice, Buffer.alloc(env.FILE_MAX_BYTES, 1), 'exact.bin');
    expect(exact.status, exact.text).toBe(201);
    const over = await upload(alice, Buffer.alloc(env.FILE_MAX_BYTES + 1, 1), 'over.bin');
    expect([over.status, codeOf(over)]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  });

  it('refuses an oversized JSON body before the api reads it', async () => {
    const alice = await signIn('alice');
    const reply = await alice.api.post('/api/chats/groups', {
      requestId: randomUUID(),
      title: 'x'.repeat(200_000),
    });
    expect([reply.status, codeOf(reply)]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  });
});

describe('ST:bad-request', () => {
  it('answers what nginx itself refuses in the shared error shape', async () => {
    const url = new URL(base);
    const reply = await new Promise<string>((done, fail) => {
      const socket = connect(Number(url.port), url.hostname);
      let text = '';
      socket.on('data', (data) => (text += data.toString()));
      socket.on('end', () => {
        done(text);
      });
      socket.on('error', fail);
      socket.write(`GET /api/%zz HTTP/1.1\r\nHost: ${url.host}\r\nConnection: close\r\n\r\n`);
    });
    expect(reply).toMatch(/^HTTP\/1\.1 400/);
    expect(reply).toContain('"code":"VALIDATION_FAILED"');
  });
});

describe('ST:restart', () => {
  it('keeps serving after the web app and an api copy are recreated', async () => {
    recreate(['web', 'api2']);
    await waitForStack();
    const alice = await signIn('alice');
    await poll(async () => (await alice.api.get('/chats/1')).status === 200, 'the web app');
    // Both copies answer again, through the proxy.
    const seen = new Set<string>();
    await poll(async () => {
      const reply = await alice.api.get('/api/health');
      if (reply.status === 200) seen.add((reply.body as { instance: string }).instance);
      return seen.size === 2;
    }, 'both copies');
    for (let n = 0; n < 20; n += 1) await expectOk(alice.api.get('/api/chats'));
    expectStatus(await alice.api.get('/api/users/me'), 200);
    await createGroup(alice, [], { title: 'after restart' });
  });
});

const expectOk = async (reply: Promise<{ status: number; text: string; body: unknown }>) => {
  expectStatus(await reply, 200);
};
