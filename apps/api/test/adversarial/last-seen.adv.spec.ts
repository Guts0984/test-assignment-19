import { describe, expect, it } from 'vitest';
import { createGroup, people, send } from '../attacker/chats';
import { useSockets } from '../attacker/live';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();
const open = useSockets(stack);

describe('hidden "last seen"', () => {
  it('appears nowhere: profile, presence, lists, sync or live events', async () => {
    const [hider, watcher] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(hider, [watcher]);
    expectStatus(await hider.api.patch('/api/users/me', { hideLastSeen: true }), 200);
    const eyes = await open(watcher, 0);
    const body = await open(hider, 1);
    const first = await eyes.emit('presence.watch', { userIds: [hider.user.id] });
    await send(hider, chatId, 'hi');
    body.close();
    await eyes.waitFor(() => eyes.of('presence').some((p) => !p.online), 'the offline notice');
    const row = await stack().db.user.findUniqueOrThrow({ where: { id: hider.user.id } });
    expect(row.lastSeenAt).not.toBeNull();
    const instant = row.lastSeenAt?.toISOString().slice(0, 19) ?? '';
    const channels = [
      JSON.stringify(first),
      JSON.stringify(eyes.received),
      (await watcher.api.get(`/api/users/${hider.user.id}`)).text,
      (await watcher.api.get(`/api/chats/${chatId}/members`)).text,
      (await watcher.api.get('/api/users?query=u_')).text,
    ];
    for (const channel of channels) expect(channel).not.toMatch(/lastSeenAt":"/);
    expect(JSON.stringify(eyes.of('presence'))).not.toContain(instant);
    // Shown again once the user allows it.
    expectStatus(await hider.api.patch('/api/users/me', { hideLastSeen: false }), 200);
    await eyes.waitFor(
      () => eyes.of('presence').some((p) => p.lastSeenAt !== null),
      'the visible time',
    );
  });
});
