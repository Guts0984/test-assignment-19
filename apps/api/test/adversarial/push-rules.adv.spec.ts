import { afterEach, describe, expect, it } from 'vitest';
import { createGroup, directChat, people, remove, removeMember, send } from '../attacker/chats';
import { useSockets } from '../attacker/live';
import { poll } from '../attacker/poll';
import { assertPushInvariants, settled, withPush } from '../attacker/pushes';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const WINDOW = 5000;
const stack = useStack({
  workers: 2,
  env: { PRESENCE_GRACE_MS: '300', ACCESS_TOKEN_TTL_SECONDS: '8000000' },
});
const open = useSockets(stack);
// A failed test must not leave the next one with a frozen clock.
afterEach(() => stack().clock.reset());
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A frozen clock, so that windows open and close exactly when the test says. */
const freeze = async () => {
  await pause(600);
  await stack().clock.freeze(new Date('2026-12-01T12:00:00.000Z'));
};
/** Waits until the workers have planned every message sent so far. */
const planned = () =>
  poll(
    async () =>
      (await stack().db.outboxJob.count({
        where: { type: 'messageFanout', status: 'pending' },
      })) === 0,
    'fan-out',
  );
const closeWindows = async (ms = WINDOW) => {
  await planned();
  await stack().clock.advance(ms);
  await poll(
    async () =>
      (await stack().db.pushBatch.count({ where: { status: { in: ['open', 'sending'] } } })) === 0,
    'pushes to be sent',
  );
};
const setup = async () => {
  const [a, b] = (await people(stack(), 2)) as [Device, Device];
  const chatId = await createGroup(a, [b], { title: 'team' });
  const token = await withPush(stack(), b);
  const got = () => stack().push.received(token);
  return { a, b, chatId, token, got };
};

describe('grouping: one push per device and chat per five seconds', () => {
  it('collects the window into one push and starts anew exactly at its end', async () => {
    await freeze();
    const { a, chatId, got } = await setup();
    await send(a, chatId, 'one');
    await planned();
    await stack().clock.advance(2000);
    await send(a, chatId, 'two');
    await planned();
    await stack().clock.advance(WINDOW - 2001);
    await send(a, chatId, 'three');
    await planned();
    await pause(500);
    expect(await got()).toEqual([]);
    await stack().clock.advance(1);
    await send(a, chatId, 'next window');
    await poll(async () => (await got()).length === 1, 'the first push');
    // The worker notes when it was sent after the answer; the clock must not move before.
    await poll(
      async () => (await stack().db.pushBatch.count({ where: { chatId, status: 'sent' } })) === 1,
      'the first push to be recorded',
    );
    expect(await got()).toMatchObject([{ chatId, count: 3, text: 'team: 3 new messages' }]);
    await closeWindows();
    expect((await got()).map((p) => p.count)).toEqual([3, 1]);
    expect((await got())[1]?.text).toContain(`${a.user.username}: next window`);
    await assertPushInvariants(stack());
    await stack().clock.reset();
  });

  it('never merges two chats', async () => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    const other = await directChat(a, b);
    await send(a, chatId, 'in group');
    await send(a, other, 'direct');
    await closeWindows();
    expect((await got()).map((p) => [p.chatId, p.count]).sort()).toEqual(
      [
        [chatId, 1],
        [other, 1],
      ].sort(),
    );
    await stack().clock.reset();
  });
});

describe('mute', () => {
  it('silences the chat but not mentions, grouped like any push', async () => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    expectStatus(await b.api.put(`/api/chats/${chatId}/mute`, { duration: 'forever' }), 204);
    await send(a, chatId, 'quiet one');
    await send(a, chatId, `look @${b.user.username}`);
    await send(a, chatId, 'quiet two');
    await closeWindows();
    expect(await got()).toMatchObject([{ count: 1 }]);
    expect((await got())[0]?.text).toContain('mentioned you');
    await stack().clock.reset();
  });

  it.each([
    [-1000, 0],
    [0, 1],
  ])('an eight hour mute %d ms from its end gives %d pushes', async (offset, pushes) => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    expectStatus(await b.api.put(`/api/chats/${chatId}/mute`, { duration: 'short' }), 204);
    await stack().clock.advance(8 * 3_600_000 + offset);
    await send(a, chatId, 'are you there');
    await closeWindows();
    await settled(stack());
    expect(await got()).toHaveLength(pushes);
    await stack().clock.reset();
  });
});

describe('who gets nothing', () => {
  it('connected devices, while an offline device of the same user gets the push', async () => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    const phone = await signIn(stack(), b.user, { copy: 1 });
    const phoneToken = await withPush(stack(), phone);
    const socket = await open(b, 0);
    await send(a, chatId, 'while the laptop is open');
    await closeWindows();
    expect(await got()).toEqual([]);
    expect(await stack().push.received(phoneToken)).toHaveLength(1);
    // Once it disconnects, later messages reach it.
    socket.close();
    await pause(500);
    await send(a, chatId, 'after you left');
    await closeWindows(WINDOW * 2);
    await settled(stack());
    expect(await got()).toHaveLength(1);
    await stack().clock.reset();
  });

  it('a device that connects before its window closes', async () => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    await send(a, chatId, 'pending');
    await planned();
    await open(b, 1);
    await closeWindows();
    expect(await got()).toEqual([]);
    await stack().clock.reset();
  });

  it('removed members, blockers, hidden and deleted messages, ended devices', async () => {
    await freeze();
    const cases: ((c: Awaited<ReturnType<typeof setup>>, seq: number) => Promise<unknown>)[] = [
      (c) => removeMember(c.a, c.chatId, c.b),
      (c) => c.b.api.put(`/api/blocks/${c.a.user.id}`),
      (c, seq) => remove(c.a, c.chatId, seq),
      (c, seq) => remove(c.b, c.chatId, seq, 'me'),
      (c) => c.b.api.del(`/api/devices/${c.b.sessionId}`),
      (c) => c.b.api.put(`/api/chats/${c.chatId}/mute`, { duration: 'forever' }),
    ];
    const pending = [];
    for (const act of cases) {
      const context = await setup();
      const message = await send(context.a, context.chatId, 'should never arrive');
      await planned();
      await act(context, message.seq);
      pending.push(context);
    }
    await closeWindows();
    for (const context of pending) expect(await context.got()).toEqual([]);
    // After removal, nothing is even planned.
    const gone = pending[0] as Awaited<ReturnType<typeof setup>>;
    await send(gone.a, gone.chatId, `later @${gone.b.user.username}`);
    await closeWindows(WINDOW * 3);
    await settled(stack());
    expect(await gone.got()).toEqual([]);
    await stack().clock.reset();
  });

  it('a blocked sender, even when mentioning', async () => {
    await freeze();
    const { a, b, chatId, got } = await setup();
    expectStatus(await b.api.put(`/api/blocks/${a.user.id}`), 204);
    await send(a, chatId, `@${b.user.username} answer me`);
    await closeWindows();
    await settled(stack());
    expect(await got()).toEqual([]);
    await stack().clock.reset();
  });
});

describe('invalid tokens', () => {
  it('are deleted and never tried again', async () => {
    const { a, b, chatId, token, got } = await setup();
    await stack().push.invalidate(token);
    await send(a, chatId, 'into the void');
    await settled(stack());
    const session = await stack().db.session.findUniqueOrThrow({ where: { id: b.sessionId } });
    expect(session.pushToken).toBeNull();
    await send(a, chatId, 'again');
    await settled(stack());
    expect(await got()).toEqual([]);
    expect(await stack().db.pushBatch.count({ where: { sessionId: b.sessionId } })).toBe(1);
  });
});
