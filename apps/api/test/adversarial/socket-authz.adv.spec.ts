import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, send } from '../attacker/chats';
import { useSockets } from '../attacker/live';
import { poll } from '../attacker/poll';
import { connectSocket } from '../attacker/socket';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ env: { TYPING_THROTTLE_MS: '2000' } });
const open = useSockets(stack);
const url = (copy = 0) => stack().copies[copy]?.url ?? '';
const trio = async () => (await people(stack(), 3)) as [Device, Device, Device];

describe('socket handshake', () => {
  it('refuses connections without a valid session', async () => {
    const [user] = await trio();
    const forged = `${user.token.slice(0, -3)}abc`;
    for (const token of [undefined, '', 'nonsense', forged, 42, { token: user.token }]) {
      await expect(connectSocket({ url: url(), token })).rejects.toThrow('UNAUTHENTICATED');
    }
  });

  it('refuses a foreign origin and long polling', async () => {
    const [user] = await trio();
    const evil = { url: url(), token: user.token, headers: { origin: 'https://evil.example' } };
    await expect(connectSocket(evil)).rejects.toThrow();
    const polling = { url: url(), token: user.token, transports: ['polling'] };
    await expect(connectSocket(polling)).rejects.toThrow();
    const ok = await connectSocket({
      url: url(),
      token: user.token,
      headers: { origin: stack().env['APP_PUBLIC_URL'] ?? '' },
    });
    ok.close();
  });
});

describe('INV-12: the socket gives no way into another chat', () => {
  it('refuses subscribe, typing, acknowledgements and presence of strangers', async () => {
    const [alice, bob, spy] = await trio();
    const secret = await createGroup(alice, [bob]);
    await send(alice, secret, 'hidden');
    const [socket, victim] = [await open(spy, 1), await open(bob, 0)];
    for (const [event, payload] of [
      ['chat.subscribe', { chatId: secret }],
      ['typing', { chatId: secret }],
      ['delivered', { chatId: secret, seq: 1 }],
      ['chat.subscribe', { chatId: 999_999 }],
    ] as const) {
      const reply = await socket.emit(event, payload);
      expect(reply, event).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    }
    const watch = await socket.emit('presence.watch', { userIds: [alice.user.id, bob.user.id] });
    expect(watch).toEqual({ ok: true, presence: [] });
    await send(alice, secret, 'still hidden');
    await victim.waitFor(() => victim.messages().length > 0, 'the control delivery');
    expect(socket.changes()).toEqual([]);
    expect(socket.of('typing')).toEqual([]);
    expect(socket.of('presence')).toEqual([]);
    expect(victim.of('typing')).toEqual([]);
    expect(await stack().db.chatDelivery.findUnique({ where: { chatId: secret } })).toBeNull();
  });

  it('ignores attempts to join rooms directly', async () => {
    const [alice, bob, spy] = await trio();
    const secret = await createGroup(alice, [bob]);
    const socket = await open(spy, 0);
    for (const event of ['join', 'subscribe', 'joinRoom']) {
      socket.raw.emit(event, `chat:${secret}`);
      socket.raw.emit(event, { room: `user:${alice.user.id}` });
    }
    socket.raw.emit('changes', { chatId: secret, changes: [] });
    await send(alice, secret, 'private');
    await new Promise((done) => setTimeout(done, 100));
    expect(socket.changes()).toEqual([]);
  });
});

describe('hostile socket input', () => {
  it.each([
    ['typing', null],
    ['typing', {}],
    ['typing', { chatId: -1 }],
    ['typing', { chatId: '1' }],
    ['typing', { chatId: 1, userId: 2 }],
    ['delivered', { chatId: 1, seq: 0 }],
    ['delivered', { chatId: 1, seq: 1.5 }],
    ['delivered', { chatId: 1e300, seq: 1 }],
    ['chat.subscribe', [1]],
    ['presence.watch', { userIds: Array.from({ length: 201 }, (_, i) => i + 1) }],
    ['presence.watch', { userIds: 'all' }],
  ])('%s %j is a coded validation error', async (event, payload) => {
    const [user] = await trio();
    const socket = await open(user);
    const reply = await socket.emit(event, payload);
    expect(reply).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(socket.connected()).toBe(true);
  });

  it('survives events without an acknowledgement and unknown events', async () => {
    const [user] = await trio();
    const socket = await open(user);
    socket.raw.emit('typing', { chatId: 'x' });
    socket.raw.emit('typing');
    socket.raw.emit('nonsense', 1, 2, 3);
    expect(await socket.emit('presence.watch', { userIds: [] })).toEqual({
      ok: true,
      presence: [],
    });
  });

  it('throttles an event flood per connection without hurting others', async () => {
    const [a, b] = await trio();
    const [flooder, other] = [await open(a), await open(b)];
    const replies = await burst(200, () => flooder.emit('presence.watch', { userIds: [] }));
    const refused = replies.filter((reply) => !reply.ok);
    expect(refused.length).toBeGreaterThanOrEqual(150);
    expect(refused[0]).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect((await other.emit('presence.watch', { userIds: [] })).ok).toBe(true);
  });

  it('drops a connection that sends an oversized frame', async () => {
    const [a, b] = await trio();
    const [attacker, other] = [await open(a), await open(b)];
    attacker.raw.emit('typing', { chatId: 1, junk: 'x'.repeat(100_000) });
    await poll(() => !attacker.connected(), 'the disconnect');
    expect(other.connected()).toBe(true);
  });
});

describe('per-IP handshake limit', () => {
  const limited = useStack({ profile: 'limiter' });

  it('throttles one address without touching others or live sockets', async () => {
    const [a, b] = (await people(limited(), 2)) as [Device, Device];
    const max = Number(limited().env['IP_LIMIT_SOCKET_MAX']);
    const connect = (token: string, ip: string, n = 0) =>
      connectSocket({ url: limited().copies[n % 2]?.url ?? '', token, ip });
    const live = await connect(a.token, '127.0.0.71');
    const attempts = await Promise.allSettled(
      Array.from({ length: max + 10 }, (_, n) => connect(a.token, '127.0.0.72', n)),
    );
    const opened = attempts.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    expect(opened).toHaveLength(max);
    for (const refused of attempts.filter((r) => r.status === 'rejected')) {
      expect(String(refused.reason)).toContain('RATE_LIMITED');
    }
    const neighbour = await connect(b.token, '127.0.0.73');
    expect(live.connected() && neighbour.connected()).toBe(true);
    for (const socket of [live, neighbour, ...opened]) socket.close();
  });
});
