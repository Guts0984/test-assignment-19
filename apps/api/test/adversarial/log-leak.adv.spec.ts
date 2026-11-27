import { afterAll, describe, expect, it } from 'vitest';
import { queuedEmails, tokenFrom } from '../attacker/mail';
import { createStack, type Stack } from '../attacker/stack';
import { newDevice, PASSWORD } from '../attacker/users';

let stack: Stack;
afterAll(() => stack.stop());

describe('logs', () => {
  it('contain no passwords, tokens or secrets, even at the most verbose level', async () => {
    stack = await createStack({ copies: 1, env: { LOG_LEVEL: 'debug' } });
    const device = await newDevice(stack);
    const refresh = device.api.cookie('mf_refresh') ?? '';
    await device.api.post('/api/auth/refresh');
    await stack.client().post('/api/auth/password-reset/request', { email: device.user.email });
    const reset = tokenFrom((await queuedEmails(stack, device.user.email)).at(-1));
    await stack
      .client()
      .post('/api/auth/login', { email: device.user.email, password: 'Sup3r-Secret-Guess' });
    await stack.client().post('/api/auth/login', undefined, { raw: `{"password":"${PASSWORD}"` });
    const output = stack.copies[0]?.process().output() ?? '';
    expect(output.length).toBeGreaterThan(0);
    const secrets = [
      PASSWORD,
      'Sup3r-Secret-Guess',
      device.token,
      refresh,
      reset,
      stack.env['JWT_ACCESS_SECRET'] ?? '',
      stack.env['PUSH_TOKEN_SECRET'] ?? '',
    ];
    for (const secret of secrets) expect(output).not.toContain(secret);
  });
});
