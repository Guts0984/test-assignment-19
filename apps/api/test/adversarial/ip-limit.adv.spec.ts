import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, newDevice, PASSWORD } from '../attacker/users';

let stack: Stack;
let proxied: Stack;
beforeAll(async () => {
  // Required limits are raised so that only the per-IP layer is observed.
  const generous = {
    LIMIT_LOGIN_MAX: '1000',
    LIMIT_LOGIN_ACCOUNT_MAX: '1000',
    LIMIT_REGISTER_MAX: '1000',
  };
  stack = await createStack({ profile: 'limiter', env: generous });
  proxied = await createStack({
    profile: 'limiter',
    copies: 1,
    env: { ...generous, TRUSTED_PROXY_IPS: '127.0.0.200' },
  });
});
afterAll(async () => {
  await stack.stop();
  await proxied.stop();
});

const loginFrom = async (n: number, ip: string) =>
  stack.client(n, { ip }).post('/api/auth/login', { email: 'a@x.test', password: 'whatever!!' });

const cases = [
  { name: 'login', limit: 'IP_LIMIT_LOGIN_MAX', send: loginFrom },
  {
    name: 'registration',
    limit: 'IP_LIMIT_REGISTER_MAX',
    send: async (n: number, ip: string) =>
      stack.client(n, { ip }).post('/api/auth/register', {
        email: `f${n}${ip.replaceAll('.', '')}@x.test`,
        username: `f${n}_${ip.replaceAll('.', '')}`,
        password: PASSWORD,
      }),
  },
  {
    name: 'password reset',
    limit: 'IP_LIMIT_RESET_MAX',
    send: async (n: number, ip: string) =>
      stack.client(n, { ip }).post('/api/auth/password-reset/request', { email: 'a@x.test' }),
  },
];

describe.each(cases)('per-IP limit on $name', ({ limit, send }) => {
  it('stops a flooding address across both copies and nobody else', async () => {
    const max = Number(stack.env[limit]);
    const flood = await burst(max + 12, (n) => send(n, '127.0.0.11'));
    const refused = flood.filter((reply) => reply.status === 429);
    expect(refused).toHaveLength(12);
    for (const reply of refused) {
      expectError(reply, 429, 'RATE_LIMITED');
      expect(Number(reply.headers['retry-after'])).toBeGreaterThan(0);
    }
    for (const ip of ['127.0.0.12', '127.0.0.13']) {
      expect((await send(500, ip)).status).not.toBe(429);
    }
  });
});

describe('per-IP limit on search', () => {
  it('limits a flood of authenticated searches by address', async () => {
    const [a, b] = [
      await newDevice(stack, { ip: '127.0.0.21' }),
      await newDevice(stack, { ip: '127.0.0.22' }),
    ];
    const flood = await burst(20, () => a.api.get('/api/users?query=ab'));
    expect(flood.filter((r) => r.status === 200)).toHaveLength(
      Number(stack.env['IP_LIMIT_SEARCH_MAX']),
    );
    expect((await b.api.get('/api/users?query=ab')).status).toBe(200);
  });
});

describe('X-Forwarded-For', () => {
  const login = (target: Stack, ip: string, forwarded: string) =>
    target
      .client(0, { ip })
      .post(
        '/api/auth/login',
        { email: 'a@x.test', password: 'whatever!!' },
        { headers: { 'x-forwarded-for': forwarded } },
      );

  it('is ignored from a direct client: it neither evades the limit nor frames others', async () => {
    const max = Number(stack.env['IP_LIMIT_LOGIN_MAX']);
    await stack.flushRedis();
    const flood = await burst(max + 5, (n) => login(stack, '127.0.0.31', `127.0.0.${100 + n}`));
    expect(flood.filter((r) => r.status === 429)).toHaveLength(5);
    // The flood claimed to be 127.0.0.32 as well; the real one is unaffected.
    await burst(max + 5, () => login(stack, '127.0.0.31', '127.0.0.32'));
    expect((await login(stack, '127.0.0.32', '')).status).toBe(401);
  });

  it('is honoured from the trusted proxy, using only the entry the proxy appended', async () => {
    const max = Number(proxied.env['IP_LIMIT_LOGIN_MAX']);
    const proxy = '127.0.0.200';
    const flood = await burst(max + 5, (n) =>
      login(proxied, proxy, `198.51.100.${n}, 203.0.113.9`),
    );
    expect(flood.filter((r) => r.status === 429)).toHaveLength(5);
    expect((await login(proxied, proxy, '203.0.113.10')).status).toBe(401);
  });
});

describe('without Redis', () => {
  it('fails closed on credentials and open elsewhere; counters reset after a flush', async () => {
    const offline = await createStack({
      copies: 1,
      env: { REDIS_URL: 'redis://127.0.0.1:1' },
    });
    try {
      const user = await createAccount(offline);
      const reply = await offline
        .client()
        .post('/api/auth/login', { email: user.email, password: PASSWORD });
      expectError(reply, 503, 'SERVICE_UNAVAILABLE');
      const found = await offline.client().get('/api/health');
      expect(found.status).toBe(200);
    } finally {
      await offline.stop();
    }
    const max = Number(stack.env['IP_LIMIT_LOGIN_MAX']);
    await burst(max + 3, (n) => loginFrom(n, '127.0.0.41'));
    await stack.flushRedis();
    expect((await loginFrom(0, '127.0.0.41')).status).toBe(401);
  });
});
