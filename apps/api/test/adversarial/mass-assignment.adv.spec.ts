import { describe, expect, it } from 'vitest';
import { createGroup, people, send } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

const EXTRA = {
  senderId: 1,
  seq: 99,
  version: 7,
  chatId: 1,
  role: 'owner',
  isModerator: true,
  createdAt: '2000-01-01T00:00:00Z',
  deletedAt: null,
  uses: -5,
  state: 'deleted',
};

describe('mass assignment', () => {
  it('refuses unknown fields on every writing route', async () => {
    const [owner, member] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, [member]);
    await send(owner, chatId);
    const chat = `/api/chats/${chatId}`;
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const writes: [string, string, object][] = [
      ['POST', '/api/chats/direct', { userId: member.user.id }],
      ['POST', '/api/chats/groups', { requestId: crypto.randomUUID(), title: 't' }],
      ['PATCH', chat, { title: 't' }],
      ['POST', `${chat}/messages`, { clientMsgId: crypto.randomUUID(), text: 't' }],
      ['PATCH', `${chat}/messages/1`, { text: 't', version: 1 }],
      ['PUT', `${chat}/messages/1/reaction`, { emoji: '👍' }],
      ['POST', `${chat}/read`, { seq: 1 }],
      ['PUT', `${chat}/mute`, { duration: 'short' }],
      ['POST', `${chat}/members`, { userIds: [member.user.id] }],
      ['PUT', `${chat}/members/${member.user.id}/role`, { role: 'admin' }],
      ['POST', `${chat}/owner`, { userId: member.user.id }],
      ['POST', `${chat}/invites`, { maxUses: 1, expiresAt }],
      ['POST', '/api/reports', { userId: member.user.id, reason: 'r' }],
    ];
    for (const [method, path, valid] of writes) {
      for (const [key, value] of Object.entries(EXTRA)) {
        if (key in valid) continue;
        const reply = await owner.api.request(method, path, { body: { ...valid, [key]: value } });
        expectError(reply, 400, 'VALIDATION_FAILED');
      }
    }
    const message = await stack().db.message.findMany({ where: { chatId } });
    expect(message.map((m) => [Number(m.seq), m.version, m.state])).toEqual([[1, 1, 'active']]);
  });
});
