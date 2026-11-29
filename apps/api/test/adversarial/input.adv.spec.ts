import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectError } from '../attacker/errors';
import { poll } from '../attacker/poll';
import { createStack, type Stack } from '../attacker/stack';
import { newDevice, PASSWORD, type Device } from '../attacker/users';

let stack: Stack;
let user: Device;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
  user = await newDevice(stack);
});
afterAll(() => stack.stop());

const valid = { email: 'ok@x.test', username: 'ok_name', password: PASSWORD };

describe('hostile bodies', () => {
  const register = (raw: string, type = 'application/json') =>
    stack.client().post('/api/auth/register', undefined, {
      raw,
      headers: { 'content-type': type },
    });

  it.each([
    ['malformed JSON', '{"email":', 400, 'VALIDATION_FAILED'],
    ['a bare string', '"hello"', 400, 'VALIDATION_FAILED'],
    ['an array', '[1,2]', 400, 'VALIDATION_FAILED'],
    ['null', 'null', 400, 'VALIDATION_FAILED'],
    [
      '__proto__',
      `{"__proto__":{"isModerator":true},"email":"a@x.test"}`,
      400,
      'VALIDATION_FAILED',
    ],
    ['constructor', `{"constructor":{"prototype":{}}}`, 400, 'VALIDATION_FAILED'],
    ['deep nesting', `{"email":${'['.repeat(5000)}${']'.repeat(5000)}}`, 400, 'VALIDATION_FAILED'],
    ['an oversized body', JSON.stringify({ email: 'x'.repeat(70_000) }), 413, 'PAYLOAD_TOO_LARGE'],
  ])('%s', async (_name, raw, status, code) => {
    expectError(await register(raw), status, code);
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'])(
    'content type %s',
    async (type) => {
      expectError(await register(JSON.stringify(valid), type), 415, 'UNSUPPORTED_MEDIA_TYPE');
    },
  );

  it('an unsupported charset', async () => {
    const reply = await register('{}', 'application/json; charset=latin-9000');
    expectError(reply, 415, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it.each([
    [{ email: 'not-an-email' }, 'email'],
    [{ email: `${'a'.repeat(250)}@x.test` }, 'email'],
    [{ username: 'ab' }, 'username'],
    [{ username: 'a'.repeat(33) }, 'username'],
    [{ username: 'has space' }, 'username'],
    [{ username: 'admin' }, 'username'],
    [{ username: 'Іван' }, 'username'],
    [{ username: "x'; DROP TABLE users;--" }, 'username'],
    [{ password: 'short' }, 'password'],
    [{ password: 'p'.repeat(129) }, 'password'],
    [{ password: 'nul byte \u0000 inside' }, 'password'],
    [{ password: 'lone \ud800 surrogate' }, 'password'],
    [{ password: 12345678901 }, 'password'],
    [{ isModerator: true }, 'isModerator'],
    [{ id: 1, createdAt: '2020-01-01' }, 'id, createdAt'],
  ])('register with %o names the field', async (override, field) => {
    const reply = await stack.client().post('/api/auth/register', { ...valid, ...override });
    expectError(reply, 400, 'VALIDATION_FAILED');
    expect(reply.body).toHaveProperty(['error', 'fields', field]);
  });
});

describe('hostile paths and queries', () => {
  it.each([
    '/api/users/0',
    '/api/users/-1',
    '/api/users/1.5',
    '/api/users/abc',
    '/api/users/99999999999999999999',
    '/api/users/NaN',
    '/api/users',
    '/api/users?query=',
    '/api/users?query=%27%20OR%201%3D1--',
    '/api/users?query=%25',
    `/api/users?query=${'a'.repeat(100)}`,
    '/api/users?query=a&query=b',
    '/api/users?query=a&admin=true',
    '/api/users?query[$ne]=1',
  ])('GET %s', async (path) => {
    expectError(await user.api.get(path), 400, 'VALIDATION_FAILED');
  });

  it.each([
    ['GET', '/api/nothing'],
    ['POST', '/api/users/me'],
    ['TRACE', '/api/users/me'],
    ['GET', '/api/../../etc/passwd'],
    ['GET', '/api/users/%2e%2e%2f'],
  ])('%s %s is a coded error', async (method, path) => {
    const reply = await user.api.request(method, path);
    expect(reply.status).toBeLessThan(500);
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expectError(reply, reply.status);
  });

  it('rejects unknown fields on updates', async () => {
    const body = { hideLastSeen: true, isModerator: true };
    expectError(await user.api.patch('/api/users/me', body), 400, 'VALIDATION_FAILED');
    const row = await stack.db.user.findUniqueOrThrow({ where: { id: user.user.id } });
    expect([row.isModerator, row.hideLastSeen]).toEqual([false, false]);
  });

  it('answers 503 with a code, not 500, while the database is unreachable', async () => {
    const broken = await createStack({ copies: 1 });
    try {
      const device = await newDevice(broken);
      const database = new URL(broken.env['DATABASE_URL'] ?? '').pathname.slice(1);
      await stack.db.$executeRawUnsafe(`ALTER DATABASE ${database} ALLOW_CONNECTIONS false`);
      await stack.db.$executeRawUnsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${database}'`,
      );
      const reply = await device.api.get('/api/users/me');
      expectError(reply, 503, 'SERVICE_UNAVAILABLE');
      await stack.db.$executeRawUnsafe(`ALTER DATABASE ${database} ALLOW_CONNECTIONS true`);
      // Connections cut with the database may still answer a coded 503 once each.
      await poll(async () => (await device.api.get('/api/users/me')).status === 200, 'recovery');
    } finally {
      await broken.stop();
    }
  });
});
