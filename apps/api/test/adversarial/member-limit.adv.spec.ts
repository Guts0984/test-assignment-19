import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people } from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';
import type { CreatedInvite } from '@messenger/shared/schemas/api/chats';

const stack = useStack({ env: { GROUP_MAX_MEMBERS: '5' } });

describe('group size limit', () => {
  it('is never exceeded by racing additions and joins', async () => {
    const [owner, ...others] = (await people(stack(), 12)) as [Device, ...Device[]];
    for (let round = 0; round < 10; round += 1) {
      const chatId = await createGroup(owner, []);
      const expiresAt = new Date(Date.now() + 60_000).toISOString();
      const link = expectStatus<CreatedInvite>(
        await owner.api.post(`/api/chats/${chatId}/invites`, { maxUses: 100, expiresAt }),
        201,
      );
      const replies = await burst(others.length, (n) => {
        const other = others[n] as Device;
        return n % 2 === 0
          ? owner.api.post(`/api/chats/${chatId}/members`, { userIds: [other.user.id] })
          : other.api.post(`/api/invites/${link.token}/join`);
      });
      expect(replies.filter((r) => r.status < 300)).toHaveLength(4);
      for (const reply of replies.filter((r) => r.status >= 300)) {
        expect(codeOf(reply)).toBe('MEMBER_LIMIT');
      }
      const chat = await stack().db.chat.findUniqueOrThrow({ where: { id: chatId } });
      expect(chat.memberCount).toBe(5);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('refuses an oversized group whole', async () => {
    const [owner, ...others] = (await people(stack(), 7)) as [Device, ...Device[]];
    const reply = await owner.api.post('/api/chats/groups', {
      requestId: crypto.randomUUID(),
      title: 'too big',
      memberIds: others.map((o) => o.user.id),
    });
    expectError(reply, 409, 'MEMBER_LIMIT');
    expect(await stack().db.chat.count({ where: { title: 'too big' } })).toBe(0);
  });
});
