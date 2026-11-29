import type { ChatList } from '@messenger/shared/schemas/api/chats';
import { describe, expect, it } from 'vitest';
import { createClient } from '../../../apps/api/test/attacker/client';
import { poll } from '../../../apps/api/test/attacker/poll';
import { connectSocket } from '../../../apps/api/test/attacker/socket';
import { env } from '../src/config/env';

const base = env.APP_PUBLIC_URL;

const signIn = async (username: string) => {
  const api = createClient({ base });
  const reply = await api.post('/api/auth/login', {
    email: `${username}@seed.test`,
    password: env.SEED_DEMO_PASSWORD,
  });
  expect(reply.status, reply.text).toBe(200);
  const { accessToken } = reply.body as { accessToken: string };
  return { token: accessToken, api: api.as(accessToken) };
};

describe('the stack through nginx', () => {
  it('serves both api copies and the API documentation', async () => {
    const seen = new Set<string>();
    await poll(async () => {
      const reply = await createClient({ base }).get('/api/health');
      seen.add((reply.body as { instance: string }).instance);
      return seen.size === 2;
    }, 'both copies to answer');
    expect([...seen].sort()).toEqual(['api1', 'api2']);
    expect((await createClient({ base }).get('/docs')).text).toContain('swagger-ui');
  });

  it('has seeded demo data that a demo user can sign in to', async () => {
    const alice = await signIn('alice');
    const reply = await alice.api.get('/api/chats');
    const list = reply.body as ChatList;
    expect(reply.status).toBe(200);
    expect(list.chats.length).toBeGreaterThan(20);
    expect(list.totalUnread).toBeGreaterThan(0);
  });

  it('delivers a message to sockets through the proxy', async () => {
    const [alice, bob] = [await signIn('alice'), await signIn('bob')];
    const found = await alice.api.get('/api/users?query=bob');
    const bobId = (found.body as { users: { id: number }[] }).users[0]?.id;
    const view = await alice.api.post('/api/chats/direct', { userId: bobId });
    const chatId = (view.body as { chat: { id: number } }).chat.id;
    // Several connections, so that both copies hold some.
    const sockets = await Promise.all(
      Array.from({ length: 4 }, () => connectSocket({ url: base, token: bob.token })),
    );
    try {
      for (const socket of sockets) {
        await socket.waitFor(() => socket.of('sync').length > 0, 'rooms');
      }
      const text = `smoke ${crypto.randomUUID()}`;
      const sent = await alice.api.post(`/api/chats/${chatId}/messages`, {
        clientMsgId: crypto.randomUUID(),
        text,
      });
      expect(sent.status, sent.text).toBe(200);
      for (const socket of sockets) {
        await socket.waitFor(() => socket.messages().some((m) => m.text === text), 'delivery');
      }
    } finally {
      for (const socket of sockets) socket.close();
    }
  });

  it('pushes to an offline device through the worker and the push stub', async () => {
    const [alice, carol] = [await signIn('alice'), await signIn('carol')];
    const issued = await createClient({ base }).post('/push-stub/tokens');
    const { token } = issued.body as { token: string };
    expect((await carol.api.put('/api/devices/current/push-token', { token })).status).toBe(204);
    const found = await alice.api.get('/api/users?query=carol');
    const carolId = (found.body as { users: { id: number }[] }).users[0]?.id;
    const view = await alice.api.post('/api/chats/direct', { userId: carolId });
    const chatId = (view.body as { chat: { id: number } }).chat.id;
    await carol.api.del(`/api/chats/${chatId}/mute`);
    const text = `push ${crypto.randomUUID()}`;
    await alice.api.post(`/api/chats/${chatId}/messages`, {
      clientMsgId: crypto.randomUUID(),
      text,
    });
    const stub = createClient({ base: `http://127.0.0.1:${env.PUSH_STUB_PORT}` });
    const headers = { authorization: `Bearer ${env.PUSH_STUB_ADMIN_TOKEN}` };
    await poll(
      async () => (await stub.get('/admin', { headers })).text.includes(text),
      'the push',
      30_000,
    );
    expect((await stub.get('/')).text).toContain(text);
    // The stub's page and control endpoint are not published through the proxy.
    expect((await createClient({ base }).get('/push-stub/')).text).not.toContain(text);
  });

  it('serves the web application on every page path', async () => {
    for (const path of ['/', '/chats/1', '/search?q=hello']) {
      const page = await createClient({ base }).get(path);
      expect(page.status).toBe(200);
      expect(page.text).toContain('<title>');
      expect(page.headers['content-security-policy']).toContain("default-src 'self'");
    }
    const worker = await createClient({ base }).get('/sw.js');
    expect(worker.headers['cache-control']).toBe('no-cache');
  });

  it('sends the registration email to the mail box', async () => {
    const name = `smoke_${crypto.randomUUID().slice(0, 8)}`;
    const reply = await createClient({ base }).post('/api/auth/register', {
      email: `${name}@smoke.test`,
      username: name,
      password: 'a long enough password',
    });
    expect(reply.status, reply.text).toBe(202);
    const box = createClient({ base: `http://127.0.0.1:${env.MAILPIT_UI_PORT}` });
    const query = encodeURIComponent(`to:"${name}@smoke.test"`);
    await poll(
      async () => (await box.get(`/api/v1/search?query=${query}`)).text.includes('Confirm'),
      'the email',
      30_000,
    );
  });

  it('refuses a file one byte over the limit with the shared error shape', async () => {
    const alice = await signIn('alice');
    const upload = (bytes: number) =>
      alice.api.request('POST', '/api/files?name=big.bin', {
        raw: Buffer.alloc(bytes, 1),
        headers: { 'content-type': 'application/octet-stream' },
      });
    const limit = 20 * 1024 * 1024;
    expect((await upload(limit)).status).toBe(201);
    const refused = await upload(limit + 1);
    expect(refused.status).toBe(413);
    expect(refused.body).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });
});
