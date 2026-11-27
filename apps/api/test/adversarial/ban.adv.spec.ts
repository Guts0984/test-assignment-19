import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, expectStatus, newDevice, PASSWORD, signIn } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(() => stack.stop());

describe('service ban', () => {
  it('ends sessions, refresh and sign-in until lifted, also after Redis loss', async () => {
    const moderator = await newDevice(stack, { isModerator: true });
    const target = await newDevice(stack, { copy: 1 });
    const other = await createAccount(stack);
    expectStatus(await moderator.api.put(`/api/moderation/users/${target.user.id}/ban`), 204);
    await stack.flushRedis();
    for (const copy of stack.copies) {
      const api = target.api.on(copy.url);
      expectError(await api.get('/api/users/me'), 403, 'ACCOUNT_BANNED');
      expectError(await api.put(`/api/blocks/${other.id}`), 403, 'ACCOUNT_BANNED');
      expectError(await api.post('/api/auth/refresh'), 401);
      const login = { email: target.user.email, password: PASSWORD };
      expectError(await api.post('/api/auth/login', login), 403, 'ACCOUNT_BANNED');
      // A wrong password must not reveal the ban.
      const guess = { ...login, password: 'wrong password' };
      expectError(await api.post('/api/auth/login', guess), 401, 'INVALID_CREDENTIALS');
    }
    expectStatus(await moderator.api.del(`/api/moderation/users/${target.user.id}/ban`), 204);
    expectError(await target.api.get('/api/users/me'), 401, 'UNAUTHENTICATED');
    const again = await signIn(stack, target.user);
    expectStatus(await again.api.put(`/api/blocks/${other.id}`), 204);
  });

  it('leaves no working session when sign-ins race the ban', async () => {
    const moderator = await newDevice(stack, { isModerator: true });
    for (let round = 0; round < 8; round += 1) {
      const user = await createAccount(stack);
      const banAt = Math.floor(Math.random() * 6);
      const logins = await burst(7, async (n) => {
        if (n === banAt) {
          return moderator.api.put(`/api/moderation/users/${user.id}/ban`);
        }
        return stack.client(n).post('/api/auth/login', { email: user.email, password: PASSWORD });
      });
      for (const reply of logins) {
        const token = (reply.body as { accessToken?: string } | undefined)?.accessToken;
        if (token) {
          expectError(await stack.client().get('/api/users/me', { token }), 403, 'ACCOUNT_BANNED');
        }
      }
      expect(await stack.db.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    }
  });

  it('is reserved to moderators, and cannot target them', async () => {
    const moderator = await newDevice(stack, { isModerator: true });
    const peer = await newDevice(stack, { isModerator: true });
    const user = await newDevice(stack);
    const path = `/api/moderation/users/${peer.user.id}/ban`;
    expectError(await user.api.put(path), 403, 'FORBIDDEN');
    expectError(await user.api.del(path), 403, 'FORBIDDEN');
    expectError(await user.api.get('/api/moderation/users?query=u'), 403, 'FORBIDDEN');
    expectError(await moderator.api.put(path), 403, 'NOT_ALLOWED');
    expectError(await moderator.api.put('/api/moderation/users/987654321/ban'), 404);
    expect((await peer.api.get('/api/users/me')).status).toBe(200);
  });
});
