import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, expectStatus, newDevice } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

interface Users {
  users: { id: number; username: string }[];
}

describe('finding people', () => {
  it('matches username prefixes literally, without oneself or banned users', async () => {
    const me = await newDevice(stack, {});
    const match = await createAccount(stack, { username: 'ann_lee' });
    await createAccount(stack, { username: 'annxlee' });
    const banned = await createAccount(stack, { username: 'ann_bad' });
    await stack.db.user.update({ where: { id: banned.id }, data: { bannedAt: new Date() } });
    const found = expectStatus<Users>(await me.api.get('/api/users?query=%40ANN_'), 200);
    expect(found.users).toEqual([{ id: match.id, username: 'ann_lee' }]);
  });

  it('hides last seen when the user chose so, and from people they blocked', async () => {
    const [me, other] = [await newDevice(stack), await newDevice(stack)];
    const seenAt = new Date('2026-02-02T02:02:02Z');
    await stack.db.user.update({ where: { id: other.user.id }, data: { lastSeenAt: seenAt } });
    const profile = async () =>
      expectStatus<{ lastSeenAt: string | null }>(
        await me.api.get(`/api/users/${other.user.id}`),
        200,
      ).lastSeenAt;
    expect(await profile()).toBe(seenAt.toISOString());
    expectStatus(await other.api.put(`/api/blocks/${me.user.id}`), 204);
    expect(await profile()).toBeNull();
    expectStatus(await other.api.del(`/api/blocks/${me.user.id}`), 204);
    expect(await profile()).toBe(seenAt.toISOString());
    expectStatus(await other.api.patch('/api/users/me', { hideLastSeen: true }), 200);
    expect(await profile()).toBeNull();
  });
});

describe('blocking', () => {
  it('is idempotent and records one feed change per real change', async () => {
    const [me, other] = [await newDevice(stack), await createAccount(stack)];
    const changes = () =>
      stack.db.changeEvent.count({ where: { kind: 'block', userId: me.user.id } });
    for (let n = 0; n < 3; n += 1) expectStatus(await me.api.put(`/api/blocks/${other.id}`), 204);
    expect(await changes()).toBe(1);
    expect(
      expectStatus<{ blocked: unknown[] }>(await me.api.get('/api/blocks'), 200).blocked,
    ).toHaveLength(1);
    for (let n = 0; n < 3; n += 1) expectStatus(await me.api.del(`/api/blocks/${other.id}`), 204);
    expect(await changes()).toBe(2);
    const row = await stack.db.block.findFirstOrThrow({ where: { blockerId: me.user.id } });
    expect([row.active, Number(row.rev)]).toEqual([false, 2]);
  });

  it('refuses blocking oneself or nobody', async () => {
    const me = await newDevice(stack);
    expectError(await me.api.put(`/api/blocks/${me.user.id}`), 400, 'VALIDATION_FAILED');
    expectError(await me.api.put('/api/blocks/999999999'), 404, 'NOT_FOUND');
  });
});
