import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { codeOf, expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, PASSWORD } from '../attacker/users';

/** Limits of env/limiter.env, with the per-IP layer off to isolate the required ones. */
let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ profile: 'limiter', env: { IP_LIMITS_ENABLED: 'false' } });
});
afterAll(() => stack.stop());

const limit = (name: string) => Number(stack.env[name]);
const attempt = (email: string, password: string, n = 0, ip = '127.0.0.1') =>
  stack.client(n, { ip }).post('/api/auth/login', { email, password });
const count = (replies: readonly { status: number }[], status: number) =>
  replies.filter((reply) => reply.status === status).length;

describe('login limit', () => {
  it('allows exactly the configured failures, counted across both copies in parallel', async () => {
    const user = await createAccount(stack);
    const replies = await burst(20, (n) => attempt(user.email, 'wrong password', n));
    expect(count(replies, 401)).toBe(limit('LIMIT_LOGIN_MAX'));
    expect(count(replies, 429)).toBe(20 - limit('LIMIT_LOGIN_MAX'));
    const refused = replies.find((reply) => reply.status === 429);
    expect(codeOf(refused as never)).toBe('RATE_LIMITED');
    expect(Number(refused?.headers['retry-after'])).toBeGreaterThan(0);
    // Even the right password waits.
    expectError(await attempt(user.email, PASSWORD, 1), 429, 'RATE_LIMITED');
  });

  it('opens again exactly when the window has passed', async () => {
    await stack.clock.freeze(new Date('2026-05-01T00:00:00Z'));
    const user = await createAccount(stack);
    for (let n = 0; n < limit('LIMIT_LOGIN_MAX'); n += 1) await attempt(user.email, 'nope', n);
    await stack.clock.advance(limit('LIMIT_LOGIN_WINDOW_S') * 1000 - 1000);
    expectError(await attempt(user.email, PASSWORD), 429);
    await stack.clock.advance(1000);
    expect((await attempt(user.email, PASSWORD)).status).toBe(200);
    await stack.clock.reset();
  });

  it('does not count successful sign-ins', async () => {
    const user = await createAccount(stack);
    for (let n = 0; n < limit('LIMIT_LOGIN_MAX') * 3; n += 1) {
      expect((await attempt(user.email, PASSWORD, n)).status).toBe(200);
    }
  });

  it('cannot be used from many addresses to lock the owner out', async () => {
    const user = await createAccount(stack);
    const home = '127.0.0.50';
    expect((await attempt(user.email, PASSWORD, 0, home)).status).toBe(200);
    const botnet = await burst(30, (n) =>
      attempt(user.email, 'guess guess', n, `127.0.0.${60 + n}`),
    );
    // The shared budget, then one attempt for every further address.
    expect(count(botnet, 401)).toBe(30);
    const again = await burst(30, (n) =>
      attempt(user.email, 'guess again', n, `127.0.0.${60 + n}`),
    );
    expect(count(again, 401)).toBe(0);
    // The owner gets in from a new address and from the known one.
    expect((await attempt(user.email, PASSWORD, 0, '127.0.0.99')).status).toBe(200);
    expect((await attempt(user.email, PASSWORD, 1, home)).status).toBe(200);
  });

  it('answers the same for unknown accounts', async () => {
    const replies = await burst(10, (n) => attempt('ghost@attack.test', 'whatever it is', n));
    expect(count(replies, 401)).toBe(limit('LIMIT_LOGIN_MAX'));
  });
});

describe('registration limit', () => {
  it('stops one address and not another', async () => {
    const register = (n: number, ip: string) =>
      stack.client(n, { ip }).post('/api/auth/register', {
        email: `r${n}_${ip.replaceAll('.', '')}@x.test`,
        username: `r${n}_${ip.replaceAll('.', '')}`,
        password: PASSWORD,
      });
    const flood = await burst(15, (n) => register(n, '127.0.0.2'));
    expect(count(flood, 202)).toBe(limit('LIMIT_REGISTER_MAX'));
    expect(count(flood, 429)).toBe(15 - limit('LIMIT_REGISTER_MAX'));
    expect((await register(100, '127.0.0.3')).status).toBe(202);
  });
});
