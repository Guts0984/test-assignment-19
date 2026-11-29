import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '../../../apps/api/test/attacker/client';
import { connectSocket } from '../../../apps/api/test/attacker/socket';
import { env } from '../src/config/env';
import { flushRedis, fromAnotherHost, recreate, waitForStack } from '../src/support/compose';
import { base, signIn } from '../src/support/people';

/** IP_LIMIT_LOGIN_MAX of `env/limiter.env`. */
const LOGIN_MAX = 8;

beforeAll(async () => {
  recreate(['api1', 'api2'], 'env/limiter.env');
  await waitForStack();
});
afterAll(async () => {
  recreate(['api1', 'api2']);
  await waitForStack();
});
// Counters are disposable: each test starts with none.
beforeEach(() => {
  flushRedis();
});

/** A failed sign-in for an account nobody has, so that only the address is counted. */
const guess = async (url: string, headers: Record<string, string> = {}) =>
  (
    await createClient({ base: url }).post(
      '/api/auth/login',
      { email: `${randomUUID()}@nobody.test`, password: 'wrong password here' },
      { headers },
    )
  ).status;

const guesses = async (url: string, n: number, headers?: () => Record<string, string>) => {
  const statuses: number[] = [];
  for (let i = 0; i < n; i += 1) statuses.push(await guess(url, headers?.()));
  return statuses;
};
const spoofed = () => ({ 'x-forwarded-for': `203.0.113.${Math.floor(Math.random() * 254) + 1}` });

describe('ST:ip-limit', () => {
  it('stops one flooding address without touching any other', async () => {
    const statuses = fromAnotherHost(`
      (async () => {
        const out = [];
        for (let i = 0; i < 60; i += 1) {
          const r = await fetch('http://nginx/api/auth/login', { method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'f' + i + '@nobody.test', password: 'wrong password here' }) });
          out.push(r.status);
        }
        console.log(JSON.stringify(out));
      })();
    `);
    const flood = JSON.parse(statuses.trim().split('\n').at(-1) ?? '[]') as number[];
    expect(flood.filter((status) => status === 401)).toHaveLength(LOGIN_MAX);
    expect(flood.filter((status) => status === 429)).toHaveLength(60 - LOGIN_MAX);
    await expect(signIn('alice')).resolves.toBeDefined();
  });
});

describe('ST:xff', () => {
  it('ignores a forged forwarding header through nginx', async () => {
    const statuses = await guesses(base, LOGIN_MAX + 4, spoofed);
    expect(statuses.slice(LOGIN_MAX)).toEqual([429, 429, 429, 429]);
  });

  it('ignores it on a copy reached around nginx', async () => {
    const direct = `http://127.0.0.1:${env.API1_PORT}`;
    const statuses = await guesses(direct, LOGIN_MAX + 4, spoofed);
    expect(statuses.slice(LOGIN_MAX)).toEqual([429, 429, 429, 429]);
  });
});

describe('ST:handshake-flood', () => {
  it('refuses the flooder only; open connections and other addresses carry on', async () => {
    const alice = await signIn('alice');
    const open = await connectSocket({ url: base, token: alice.token });
    try {
      const output = fromAnotherHost(`
        const { io } = require('socket.io-client');
        const attempt = () => new Promise((done) => {
          const s = io('http://nginx', { transports: ['websocket'], reconnection: false,
            forceNew: true, auth: { token: 'forged' } });
          s.on('connect_error', (e) => { s.close(); done(e.message); });
          s.on('connect', () => { s.close(); done('connected'); });
        });
        (async () => {
          const out = [];
          for (let i = 0; i < 30; i += 1) out.push(await attempt());
          console.log(JSON.stringify(out));
        })();
      `);
      const seen = JSON.parse(output.trim().split('\n').at(-1) ?? '[]') as string[];
      expect(seen).not.toContain('connected');
      expect(seen.filter((code) => code === 'RATE_LIMITED').length).toBeGreaterThanOrEqual(25);
      expect(open.connected()).toBe(true);
      const second = await connectSocket({ url: base, token: alice.token });
      second.close();
    } finally {
      open.close();
    }
  });
});
