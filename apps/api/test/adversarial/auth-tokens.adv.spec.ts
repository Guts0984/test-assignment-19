import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { codeOf, expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { expectStatus, newDevice } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(() => stack.stop());

const me = (token: string, copy = 0) => stack.client(copy).get('/api/users/me', { token });
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('access tokens', () => {
  it('rejects forged, unsigned, foreign-key and expired tokens on both copies', async () => {
    const device = await newDevice(stack);
    const other = await newDevice(stack);
    const [header = '', payload = '', signature = ''] = device.token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp: number };
    const sign = (key: string, sid: number, sub: number) =>
      new SignJWT({ sid })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(String(sub))
        .setExpirationTime(claims.exp)
        .sign(new TextEncoder().encode(key));
    const secret = stack.env['JWT_ACCESS_SECRET'] ?? '';
    const forged = [
      `${header}.${part({ ...claims, sub: String(other.user.id) })}.${signature}`,
      `${part({ alg: 'none' })}.${payload}.`,
      `${part({ alg: 'none' })}.${payload}.${signature}`,
      `${header}.${payload}.`,
      await sign('x'.repeat(40), device.sessionId, device.user.id),
      // Correctly signed, but the session belongs to someone else.
      await sign(secret, other.sessionId, device.user.id),
      await sign(secret, 999_999_999, device.user.id),
      'garbage',
    ];
    for (const token of forged) {
      for (const copy of [0, 1]) expectError(await me(token, copy), 401, 'UNAUTHENTICATED');
    }
    expect((await me(device.token, 1)).status).toBe(200);
  });

  it('expires after its lifetime on the shared clock', async () => {
    await stack.clock.freeze(new Date('2026-04-01T00:00:00Z'));
    const device = await newDevice(stack);
    await stack.clock.advance(899_000);
    expect((await me(device.token, 1)).status).toBe(200);
    await stack.clock.advance(1000);
    expectError(await me(device.token), 401, 'UNAUTHENTICATED');
    await stack.clock.reset();
  });
});

describe('refresh tokens', () => {
  const refreshWith = (token: string, copy = 0) => {
    const client = stack.client(copy);
    client.setCookie('mf_refresh', token);
    return { client, reply: client.post('/api/auth/refresh') };
  };

  it('reuse of a rotated token revokes the whole session', async () => {
    const device = await newDevice(stack);
    const first = device.api.cookie('mf_refresh') ?? '';
    expectStatus(await device.api.post('/api/auth/refresh'), 200);
    const second = device.api.cookie('mf_refresh') ?? '';
    const rotated = expectStatus<{ accessToken: string }>(
      await device.api.on(stack.copies[1]?.url ?? '').post('/api/auth/refresh'),
      200,
    );
    expect(second).not.toBe(first);
    // The thief replays the first token, whose successor has been used.
    expectError(await refreshWith(first, 1).reply, 401, 'TOKEN_INVALID');
    expectError(await refreshWith(device.api.cookie('mf_refresh') ?? '').reply, 401);
    expectError(await me(rotated.accessToken), 401, 'UNAUTHENTICATED');
  });

  it.each([0, 11_000, 3 * 86_400_000])(
    'a lost answer never ends the session, retried after %d ms',
    async (delay) => {
      await stack.clock.freeze(new Date('2026-04-02T00:00:00Z'));
      const device = await newDevice(stack);
      const old = device.api.cookie('mf_refresh') ?? '';
      // Several answers are lost in a row, on both copies.
      const lost: string[] = [];
      for (let n = 0; n < 3; n += 1) {
        const { client, reply } = refreshWith(old, n);
        expectStatus(await reply, 200);
        lost.push(client.cookie('mf_refresh') ?? '');
        await stack.clock.advance(delay);
      }
      const retry = refreshWith(old, 1);
      expectStatus(await retry.reply, 200);
      expectStatus(await retry.client.post('/api/auth/refresh'), 200);
      // A lost token that turns up after all is in someone else's hands.
      expectError(await refreshWith(lost[1] ?? '').reply, 401, 'TOKEN_INVALID');
      expectError(await retry.client.post('/api/auth/refresh'), 401);
      await stack.clock.reset();
    },
  );

  it('a thief who exchanges a stolen token first is found out by the owner', async () => {
    const device = await newDevice(stack);
    const stolen = device.api.cookie('mf_refresh') ?? '';
    expectStatus(await device.api.post('/api/auth/refresh'), 200);
    const thief = refreshWith(stolen, 1);
    expectStatus(await thief.reply, 200);
    expectStatus(await thief.client.post('/api/auth/refresh'), 200);
    expectError(await device.api.post('/api/auth/refresh'), 401, 'TOKEN_INVALID');
    expectError(await thief.client.post('/api/auth/refresh'), 401);
  });

  it('parallel refreshes of one token: whichever answer is kept works, the rest end it', async () => {
    for (let round = 0; round < 5; round += 1) {
      const device = await newDevice(stack);
      const token = device.api.cookie('mf_refresh') ?? '';
      const attempts = await burst(10, async (n) => {
        const { client, reply } = refreshWith(token, n);
        return { status: (await reply).status, cookie: client.cookie('mf_refresh') ?? '' };
      });
      expect(attempts.map((a) => a.status)).toEqual(attempts.map(() => 200));
      const [kept, other] = [attempts[round], attempts[round + 1]];
      const next = refreshWith(kept?.cookie ?? '', 1);
      expectStatus(await next.reply, 200);
      expectError(await refreshWith(other?.cookie ?? '').reply, 401, 'TOKEN_INVALID');
      expectError(await next.client.post('/api/auth/refresh'), 401);
    }
  });

  it('keeps a bounded number of unused tokens', async () => {
    const device = await newDevice(stack);
    const token = device.api.cookie('mf_refresh') ?? '';
    for (let n = 0; n < 25; n += 1) expectStatus(await refreshWith(token, n).reply, 200);
    const { sessionId } = device;
    const unused = await stack.db.refreshToken.count({ where: { sessionId, usedAt: null } });
    expect(unused).toBe(20);
  });

  it('refuses a refresh or logout driven by a foreign origin', async () => {
    const device = await newDevice(stack);
    const evil = { headers: { origin: 'https://evil.example' } };
    expectError(await device.api.post('/api/auth/refresh', undefined, evil), 403, 'FORBIDDEN');
    expectError(await device.api.post('/api/auth/logout', undefined, evil), 403, 'FORBIDDEN');
    expect((await me(device.token)).status).toBe(200);
    const reply = await device.api.get('/api/users/me', evil);
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
    expect(codeOf(await refreshWith('no-such-token').reply)).toBe('TOKEN_INVALID');
  });
});
