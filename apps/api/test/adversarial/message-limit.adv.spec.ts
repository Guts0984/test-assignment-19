import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, send, sendRaw } from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { createStack } from '../attacker/stack';
import { createAccount, type Device } from '../attacker/users';
import { createAccessTokens } from '../../src/modules/auth/access-token';

const stack = useStack();
const duo = async () => (await people(stack(), 2)) as [Device, Device];
const onCopy = (device: Device, n: number): Device => ({
  ...device,
  api: device.api.on(stack().copies[n % 2]?.url ?? ''),
});

describe('20 messages per 10 s per user and chat', () => {
  it('holds exactly under a parallel burst split across both copies', async () => {
    const [a, b] = await duo();
    for (let round = 0; round < 5; round += 1) {
      const chatId = await createGroup(a, [b]);
      const replies = await burst(60, (n) => sendRaw(onCopy(a, n), chatId, { text: `${n}` }));
      expect(replies.filter((r) => r.status === 200)).toHaveLength(20);
      const refused = replies.filter((r) => r.status !== 200);
      expect(new Set(refused.map(codeOf))).toEqual(new Set(['RATE_LIMITED']));
      expect(Number(refused[0]?.headers['retry-after'])).toBeGreaterThan(0);
      // Another user and another chat are unaffected.
      await send(b, chatId, 'other user');
      await send(a, await createGroup(a, [b]), 'other chat');
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('cannot be passed by racing one client id with different bodies', async () => {
    await stack().clock.freeze(new Date('2026-11-01T00:00:00Z'));
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    for (let round = 0; round < 60; round += 1) {
      const clientMsgId = crypto.randomUUID();
      await burst(4, (n) => sendRaw(onCopy(a, n), chatId, { clientMsgId, text: `${round}:${n}` }));
    }
    expect(await stack().db.message.count({ where: { chatId } })).toBe(20);
    await stack().clock.reset();
  });

  it('frees a slot exactly ten seconds after it was used', async () => {
    await stack().clock.freeze(new Date('2026-11-01T00:00:00Z'));
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    for (let n = 0; n < 20; n += 1) await send(a, chatId, `${n}`);
    expectError(await sendRaw(a, chatId, { text: '21st' }), 429, 'RATE_LIMITED');
    await stack().clock.advance(9_000);
    expectError(await sendRaw(a, chatId, { text: 'early' }), 429);
    await stack().clock.advance(1_000);
    expect((await sendRaw(a, chatId, { text: 'on time' })).status).toBe(200);
    await stack().clock.reset();
  });

  it('does not count refused sends, and resets with Redis', async () => {
    const [a, b] = await duo();
    const chatId = await createGroup(a, [b]);
    for (let n = 0; n < 40; n += 1) {
      expectError(await sendRaw(a, chatId, { text: 'bad', replyToSeq: 999 }), 404);
    }
    for (let n = 0; n < 20; n += 1) await send(a, chatId, `${n}`);
    expectError(await sendRaw(a, chatId, { text: 'full' }), 429);
    await stack().flushRedis();
    await send(a, chatId, 'after the flush');
  });

  it('keeps creating chats and sending without Redis, promptly', async () => {
    const offline = await createStack({ copies: 1, env: { REDIS_URL: 'redis://127.0.0.1:1' } });
    try {
      // Sign-in is refused without Redis, so the session is made through the database.
      const user = await createAccount(offline);
      const now = new Date();
      const session = await offline.db.session.create({
        data: { userId: user.id, userAgent: 't', ip: 't', createdAt: now, lastActiveAt: now },
      });
      const tokens = createAccessTokens(offline.env['JWT_ACCESS_SECRET'] ?? '', 900);
      const token = await tokens.sign({ userId: BigInt(user.id), sessionId: session.id }, now);
      const api = offline.client().as(token);
      const device = { user, sessionId: Number(session.id), token, api };
      const started = performance.now();
      const chatId = await createGroup(device, []);
      for (let n = 0; n < 25; n += 1) await send(device, chatId, `${n}`);
      expect((await api.get('/api/sync?cursor=0')).status).toBe(200);
      expect((await api.del(`/api/devices/${device.sessionId}`)).status).toBe(204);
      expect(performance.now() - started).toBeLessThan(10_000);
    } finally {
      await offline.stop();
    }
  });
});
