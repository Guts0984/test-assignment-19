import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Reply } from '../attacker/client';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, PASSWORD } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

const visible = (reply: Reply) => ({
  status: reply.status,
  body: reply.text,
  cookies: reply.headers['set-cookie'] ?? [],
});
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

describe('account enumeration', () => {
  it('answers registration, reset and failed login alike for known and unknown emails', async () => {
    const known = await createAccount(stack);
    const pairs = [
      (email: string, n: number) =>
        stack
          .client()
          .post('/api/auth/register', { email, username: `probe_${n}`, password: PASSWORD }),
      (email: string) => stack.client().post('/api/auth/password-reset/request', { email }),
      (email: string) => stack.client().post('/api/auth/login', { email, password: 'not the one' }),
    ];
    for (const [index, probe] of pairs.entries()) {
      const there = visible(await probe(known.email, index * 2));
      const absent = visible(await probe(`nobody${index}@attack.test`, index * 2 + 1));
      expect(there).toEqual(absent);
    }
  });

  it('spends similar time on a wrong password and an unknown email', async () => {
    const known = await createAccount(stack);
    const time = async (email: string) => {
      const started = performance.now();
      await stack.client().post('/api/auth/login', { email, password: 'not the one' });
      return performance.now() - started;
    };
    const existing: number[] = [];
    const unknown: number[] = [];
    for (let n = 0; n < 15; n += 1) {
      existing.push(await time(known.email));
      unknown.push(await time(`ghost${n}@attack.test`));
    }
    // Password hashing dominates both; skipping it would make this ratio tiny.
    expect(median(unknown) / median(existing)).toBeGreaterThan(0.5);
    expect(median(unknown) / median(existing)).toBeLessThan(2);
  });
});
