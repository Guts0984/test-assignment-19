import { describe, expect, it } from 'vitest';
import { createGroup, people, removeMember, send } from '../attacker/chats';
import { connectSocket, type TestSocket } from '../attacker/socket';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

describe('a chat with more connections than one slice', () => {
  it('reaches all of them in order, and nobody removed meanwhile', async () => {
    const [owner, crowd, leaver] = (await people(stack(), 3)) as [Device, Device, Device];
    const chatId = await createGroup(owner, [crowd, leaver]);
    const open = (device: Device) =>
      connectSocket({ url: stack().copies[0]?.url ?? '', token: device.token });
    const sockets: TestSocket[] = [];
    for (let at = 0; at < 450; at += 50) {
      const batch = Array.from({ length: 50 }, () => open(crowd));
      sockets.push(...(await Promise.all(batch)));
    }
    const gone = await open(leaver);
    for (const socket of [...sockets, gone]) {
      await socket.waitFor(() => socket.of('sync').length > 0, 'rooms');
    }
    const sending = Array.from({ length: 5 }, (_, n) => send(owner, chatId, `m${n}`));
    await Promise.all(sending);
    expect((await removeMember(owner, chatId, leaver)).status).toBe(204);
    await send(owner, chatId, 'after the removal');
    for (const socket of sockets) {
      await socket.waitFor(() => socket.messages().length === 6, 'every message');
      expect(socket.messages().map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    }
    expect(gone.messages().map((m) => m.text)).not.toContain('after the removal');
    for (const socket of [...sockets, gone]) socket.close();
  });
});
