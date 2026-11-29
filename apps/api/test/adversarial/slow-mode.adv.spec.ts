import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, send, sendRaw } from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({ env: { ACCESS_TOKEN_TTL_SECONDS: '8000000' } });

const slowGroup = async (seconds: number) => {
  const [owner, member] = (await people(stack(), 2)) as [Device, Device];
  const chatId = await createGroup(owner, [member]);
  const reply = await owner.api.patch(`/api/chats/${chatId}`, { slowModeSeconds: seconds });
  expectStatus(reply, 200);
  return { owner, member, chatId };
};

describe('slow mode', () => {
  it('lets exactly one of many parallel sends through, on both copies and after a flush', async () => {
    const { member, chatId } = await slowGroup(30);
    await stack().clock.freeze(new Date('2026-11-02T00:00:00Z'));
    for (let round = 0; round < 20; round += 1) {
      await stack().clock.advance(30_000);
      const replies = await burst(8, (n) =>
        sendRaw({ ...member, api: member.api.on(stack().copies[n % 2]?.url ?? '') }, chatId, {
          text: `${round}-${n}`,
        }),
      );
      expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
      const refused = replies.filter((r) => r.status !== 200);
      expect(new Set(refused.map(codeOf))).toEqual(new Set(['SLOW_MODE']));
      expect(refused[0]?.headers['retry-after']).toBe('30');
      await stack().flushRedis();
      expectError(await sendRaw(member, chatId, { text: 'after flush' }), 429, 'SLOW_MODE');
    }
    await stack().clock.reset();
    await assertInvariants(stack(), { replay: false });
  });

  it('opens at exactly N seconds, exempts admins and spares retries', async () => {
    await stack().clock.freeze(new Date('2026-11-03T00:00:00Z'));
    const { owner, member, chatId } = await slowGroup(60);
    const body = { text: 'first', clientMsgId: crypto.randomUUID() };
    await send(member, chatId, body);
    await send(member, chatId, body);
    await stack().clock.advance(59_000);
    expectError(await sendRaw(member, chatId, { text: 'early' }), 429, 'SLOW_MODE');
    await stack().clock.advance(1_000);
    await send(member, chatId, 'on time');
    for (let n = 0; n < 5; n += 1) await send(owner, chatId, `owner ${n}`);
    // Leaving and rejoining does not reset the wait.
    expectStatus(await member.api.post(`/api/chats/${chatId}/leave`), 204);
    expectStatus(
      await owner.api.post(`/api/chats/${chatId}/members`, { userIds: [member.user.id] }),
      204,
    );
    expectError(await sendRaw(member, chatId, { text: 'rejoined' }), 429, 'SLOW_MODE');
    for (const seconds of [-1, 3601, 1.5]) {
      const reply = await owner.api.patch(`/api/chats/${chatId}`, { slowModeSeconds: seconds });
      expectError(reply, 400, 'VALIDATION_FAILED');
    }
    await stack().clock.reset();
  });
});
