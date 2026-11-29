import type { Presence } from '@messenger/shared/schemas/socket';
import { describe, expect, it } from 'vitest';
import { createGroup, directChat, people, send } from '../attacker/chats';
import { useSockets } from '../attacker/live';
import { poll } from '../attacker/poll';
import type { TestSocket } from '../attacker/socket';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const stack = useStack();
const open = useSockets(stack);
const pair = async () => {
  const [a, b] = (await people(stack(), 2)) as [Device, Device];
  return [a, b, await createGroup(a, [b])] as const;
};
const watch = async (socket: TestSocket, user: Device): Promise<Presence> => {
  const reply = await socket.emit('presence.watch', { userIds: [user.user.id] });
  expect(reply.ok).toBe(true);
  return (reply as unknown as { presence: Presence[] }).presence[0] as Presence;
};
const latest = (socket: TestSocket) => socket.of('presence').at(-1);

describe('presence', () => {
  it('follows connections across copies, one device at a time', async () => {
    const [a, b] = await pair();
    const watcher = await open(a, 0);
    expect(await watch(watcher, b)).toMatchObject({ online: false });
    const laptop = await open(b, 1);
    await watcher.waitFor(() => latest(watcher)?.online === true, 'online');
    const phone = await open(await signIn(stack(), b.user), 0);
    laptop.close();
    await new Promise((done) => setTimeout(done, 1500));
    expect(latest(watcher)?.online).toBe(true);
    phone.close();
    await watcher.waitFor(() => latest(watcher)?.online === false, 'offline');
    expect(latest(watcher)?.lastSeenAt).not.toBeNull();
  });

  it('expires the connections of a killed copy within seconds', async () => {
    const [a, b] = await pair();
    const watcher = await open(a, 0);
    await open(b, 1);
    expect(await watch(watcher, b)).toMatchObject({ online: true });
    await stack().copies[1]?.kill();
    const killed = performance.now();
    await watcher.waitFor(() => latest(watcher)?.online === false, 'offline after the kill');
    expect(performance.now() - killed).toBeLessThan(6000);
    await stack().copies[1]?.start();
  });

  it('is rebuilt after Redis loses everything', async () => {
    const [a, b] = await pair();
    const watcher = await open(a, 0);
    await open(b, 1);
    for (let round = 0; round < 3; round += 1) {
      await stack().flushRedis();
      await poll(async () => (await watch(watcher, b)).online, 'presence after the flush', 4000);
    }
  });
});

describe('typing', () => {
  it('reaches the others across copies, throttled, never the typist', async () => {
    const [a, b, chatId] = await pair();
    const [mine, theirs] = [await open(a, 0), await open(b, 1)];
    for (let n = 0; n < 10; n += 1) await mine.emit('typing', { chatId });
    await theirs.waitFor(() => theirs.of('typing').length > 0, 'typing');
    expect(theirs.of('typing')).toEqual([
      { chatId, userId: a.user.id, username: a.user.username, expiresInMs: 5000 },
    ]);
    expect(mine.of('typing')).toEqual([]);
  });

  it('is withheld between blocked people, in direct chats and groups', async () => {
    const [a, b, group] = await pair();
    const direct = await directChat(a, b);
    expectStatus(await a.api.put(`/api/blocks/${b.user.id}`), 204);
    const [blocker, blocked] = [await open(a, 0), await open(b, 1)];
    expect(await blocked.emit('typing', { chatId: direct })).toMatchObject({
      ok: false,
      error: { code: 'CHAT_BLOCKED' },
    });
    expect((await blocker.emit('typing', { chatId: group })).ok).toBe(true);
    await send(a, group, 'marker');
    await blocked.waitFor(() => blocked.messages().length > 0, 'a later event');
    expect(blocked.of('typing')).toEqual([]);
    expect(await watch(blocked, a)).toEqual({ userId: a.user.id, online: false, lastSeenAt: null });
    expect(await watch(blocker, b)).toMatchObject({ online: true });
  });
});
