import type { CreatedInvite } from '@messenger/shared/schemas/api/chats';
import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, removeMember } from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({ env: { ACCESS_TOKEN_TTL_SECONDS: '8000000' } });

const invite = async (owner: Device, chatId: number, maxUses: number, lifetimeMs = 3_600_000) => {
  const expiresAt = new Date(stack().clock.now().getTime() + lifetimeMs).toISOString();
  const reply = await owner.api.post(`/api/chats/${chatId}/invites`, { maxUses, expiresAt });
  return expectStatus<CreatedInvite>(reply, 201);
};
const join = (device: Device, token: string, copy = 0) =>
  device.api.on(stack().copies[copy % 2]?.url ?? '').post(`/api/invites/${token}/join`);
const members = async (chatId: number) =>
  stack().db.membership.count({ where: { chatId, removedAt: null } });

describe('INV-7: the invite limit is exact', () => {
  it('admits exactly 50 of 100 simultaneous joiners', async () => {
    const crowd = await people(stack(), 101);
    const [owner, ...joiners] = crowd as [Device, ...Device[]];
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, []);
      const link = await invite(owner, chatId, 50);
      const replies = await burst(100, (n) => join(joiners[n] as Device, link.token, n));
      expect(replies.filter((r) => r.status === 200)).toHaveLength(50);
      const refused = replies.filter((r) => r.status !== 200);
      expect(new Set(refused.map((r) => `${r.status} ${codeOf(r)}`))).toEqual(
        new Set(['410 INVITE_EXHAUSTED']),
      );
      expect(await members(chatId)).toBe(51);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('charges a joiner once for repeated and interrupted attempts, across restarts', async () => {
    const [owner, a, b, c] = (await people(stack(), 4)) as [Device, Device, Device, Device];
    const chatId = await createGroup(owner, []);
    const link = await invite(owner, chatId, 2);
    const first = Promise.allSettled(Array.from({ length: 10 }, (_, n) => join(a, link.token, n)));
    await stack().copies[1]?.kill();
    await stack().flushRedis();
    await first;
    await stack().copies[1]?.start();
    for (let n = 0; n < 3; n += 1) expectStatus(await join(a, link.token, n), 200);
    expectStatus(await join(b, link.token), 200);
    expectError(await join(c, link.token), 410, 'INVITE_EXHAUSTED');
    expectStatus(await join(a, link.token), 200);
    expect(await members(chatId)).toBe(3);
    await assertInvariants(stack());
  });

  it.each([
    [-1000, 200],
    [0, 410],
    [1000, 410],
  ])('at expiry %d ms a join answers %d', async (offset, status) => {
    await stack().clock.freeze(new Date('2026-09-01T00:00:00Z'));
    const [owner, guest] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, []);
    const link = await invite(owner, chatId, 5);
    await stack().clock.advance(3_600_000 + offset);
    const reply = await join(guest, link.token);
    expect(reply.status, reply.text).toBe(status);
    if (status === 410) {
      expectError(reply, 410, 'INVITE_EXPIRED');
      expectError(await guest.api.get(`/api/invites/${link.token}`), 410, 'INVITE_EXPIRED');
    }
    await stack().clock.reset();
  });

  it('refuses revoked and unknown links, bad terms, and removed members', async () => {
    const [owner, kicked, quitter] = (await people(stack(), 3)) as [Device, Device, Device];
    const chatId = await createGroup(owner, []);
    const link = await invite(owner, chatId, 10);
    for (const device of [kicked, quitter]) expectStatus(await join(device, link.token), 200);
    expectStatus(await removeMember(owner, chatId, kicked), 204);
    expectStatus(await quitter.api.post(`/api/chats/${chatId}/leave`), 204);
    expectError(await join(kicked, link.token), 403, 'REMOVED_FROM_GROUP');
    expectStatus(await join(quitter, link.token), 200);
    expectError(await join(kicked, 'no-such-token'), 404, 'INVITE_INVALID');
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    for (const body of [
      { maxUses: -1, expiresAt },
      { maxUses: 0, expiresAt },
      { maxUses: 1.5, expiresAt },
      { maxUses: 5, expiresAt: '2000-01-01T00:00:00Z' },
      { maxUses: 5, expiresAt: '3000-01-01T00:00:00Z' },
      { maxUses: 5, expiresAt, uses: -100 },
    ]) {
      expectError(
        await owner.api.post(`/api/chats/${chatId}/invites`, body),
        400,
        'VALIDATION_FAILED',
      );
    }
    expectStatus(await owner.api.del(`/api/chats/${chatId}/invites/${link.id}`), 204);
    expectError(await join(kicked, link.token), 404, 'INVITE_INVALID');
    await assertInvariants(stack(), { replay: false });
  });
});
