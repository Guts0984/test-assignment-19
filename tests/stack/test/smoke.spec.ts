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
