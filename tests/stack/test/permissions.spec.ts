import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createGroup,
  directChat,
  send,
  sendRaw,
  uploadId,
} from '../../../apps/api/test/attacker/chats';
import { codeOf } from '../../../apps/api/test/attacker/errors';
import { connectSocket } from '../../../apps/api/test/attacker/socket';
import { expectStatus } from '../../../apps/api/test/attacker/users';
import { base, crowd } from '../src/support/people';

describe('ST:permissions (AC-15)', () => {
  it('shows a foreign chat to nobody: seq, search, file, socket', async () => {
    const [owner, member, stranger] = await crowd(3, 200);
    if (!owner || !member || !stranger) throw new Error('missing users');
    const chatId = await createGroup(owner, [member], { title: 'private' });
    const secret = `needle${randomUUID().replaceAll('-', '')}`;
    const fileId = await uploadId(owner, Buffer.from(secret), 'secret.txt');
    const message = await send(owner, chatId, { text: secret, attachmentIds: [fileId] });

    for (const query of ['', `?around=${message.seq}`, '?before=100', '?after=0']) {
      const reply = await stranger.api.get(`/api/chats/${chatId}/messages${query}`);
      expect(reply.status, query).toBeGreaterThanOrEqual(403);
      expect(reply.text).not.toContain(secret);
    }
    for (const path of [`/api/search?q=${secret}`, `/api/search?q=${secret}&chatId=${chatId}`]) {
      expect((await stranger.api.get(path)).text).not.toContain(`"text":"${secret}"`);
    }
    const link = await stranger.api.post(`/api/files/${fileId}/link`, { variant: 'original' });
    expect(link.status).toBeGreaterThanOrEqual(403);
    const socket = await connectSocket({ url: base, token: stranger.token });
    try {
      await socket.waitFor(() => socket.of('sync').length > 0, 'rooms');
      const subscribed = await socket.emit('chat.subscribe', { chatId });
      expect(subscribed.ok).toBe(false);
      await send(owner, chatId, `${secret} again`);
      // The member's own message arrives after the secret one, so the wait is bounded.
      const mine = await createGroup(stranger, []);
      await socket.emit('chat.subscribe', { chatId: mine });
      await send(stranger, mine, 'marker');
      await socket.waitFor(() => socket.messages().some((m) => m.text === 'marker'), 'marker');
      expect(socket.messages().filter((m) => m.chatId === chatId)).toEqual([]);
    } finally {
      socket.close();
    }
  });

  it('refuses a blocked person who writes to the direct chat', async () => {
    const [a, b] = await crowd(2, 210);
    if (!a || !b) throw new Error('missing users');
    const chatId = await directChat(a, b);
    await send(a, chatId, 'before the block');
    expectStatus(await b.api.put(`/api/blocks/${a.user.id}`), 204);
    const refused = await sendRaw(a, chatId, { text: 'after the block' });
    expect([refused.status, codeOf(refused)]).toEqual([403, 'CHAT_BLOCKED']);
    expectStatus(await b.api.del(`/api/blocks/${a.user.id}`), 204);
  });
});
