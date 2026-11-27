import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectError } from '../attacker/errors';
import { queuedEmails, tokenFrom } from '../attacker/mail';
import { createStack, type Stack } from '../attacker/stack';
import { createAccount, expectStatus, newDevice, PASSWORD, signIn } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

const form = (name: string) => ({ email: `${name}@x.test`, username: name, password: PASSWORD });

describe('registration', () => {
  it('creates the account only through the emailed link, which works once', async () => {
    const api = stack.client();
    expectStatus(await api.post('/api/auth/register', form('newcomer')), 202);
    expectError(
      await api.post('/api/auth/login', form_login('newcomer')),
      401,
      'INVALID_CREDENTIALS',
    );
    const token = tokenFrom((await queuedEmails(stack, 'newcomer@x.test')).at(-1));
    expectStatus(await api.post('/api/auth/confirm', { token }), 204);
    expectError(await api.post('/api/auth/confirm', { token }), 401, 'TOKEN_INVALID');
    const reply = await api.post('/api/auth/login', form_login('newcomer'));
    const session = expectStatus<{ user: { username: string } }>(reply, 200);
    expect(session.user.username).toBe('newcomer');
    expect(String(reply.headers['set-cookie'])).toMatch(/mf_refresh=.*HttpOnly.*SameSite=Strict/);
  });

  it('shows a field error for a taken username', async () => {
    const taken = await createAccount(stack);
    const reply = await stack.client().post('/api/auth/register', {
      ...form('other_person'),
      username: taken.username.toUpperCase(),
    });
    expectError(reply, 409, 'USERNAME_TAKEN');
    expect(reply.body).toHaveProperty('error.fields.username');
  });

  it('keeps what each link promised when the same email registers twice', async () => {
    const api = stack.client();
    const mine = { ...form('first_choice'), email: 'twice@x.test' };
    const theirs = {
      ...form('second_choice'),
      email: 'twice@x.test',
      password: 'attacker password',
    };
    expectStatus(await api.post('/api/auth/register', mine), 202);
    expectStatus(await api.post('/api/auth/register', theirs), 202);
    const [first] = await queuedEmails(stack, 'twice@x.test');
    expectStatus(await api.post('/api/auth/confirm', { token: tokenFrom(first) }), 204);
    const login = { email: 'twice@x.test', password: PASSWORD };
    expectStatus(await api.post('/api/auth/login', login), 200);
    expectError(await api.post('/api/auth/login', { ...login, password: theirs.password }), 401);
    const second = (await queuedEmails(stack, 'twice@x.test'))[1];
    expectError(await api.post('/api/auth/confirm', { token: tokenFrom(second) }), 401);
  });

  it('rejects an expired link, exactly at its lifetime', async () => {
    const api = stack.client();
    const day = 24 * 3_600_000;
    await stack.clock.freeze(new Date('2026-03-01T00:00:00Z'));
    for (const name of ['early_bird', 'late_bird']) {
      expectStatus(await api.post('/api/auth/register', form(name)), 202);
    }
    const link = async (name: string) =>
      tokenFrom((await queuedEmails(stack, `${name}@x.test`))[0]);
    await stack.clock.advance(day - 1000);
    expectStatus(await api.post('/api/auth/confirm', { token: await link('early_bird') }), 204);
    await stack.clock.advance(1000);
    expectError(await api.post('/api/auth/confirm', { token: await link('late_bird') }), 401);
    await stack.clock.reset();
  });
});

const form_login = (name: string) => ({ email: `${name}@x.test`, password: PASSWORD });

describe('password reset', () => {
  it('sets a new password once and ends every session', async () => {
    const device = await newDevice(stack);
    const api = stack.client();
    const body = { email: device.user.email };
    expectStatus(await api.post('/api/auth/password-reset/request', body), 202);
    const token = tokenFrom((await queuedEmails(stack, device.user.email)).at(-1));
    const next = { token, password: 'a brand new password' };
    expectStatus(await api.post('/api/auth/password-reset/confirm', next), 204);
    expectError(await api.post('/api/auth/password-reset/confirm', next), 401, 'TOKEN_INVALID');
    expectError(await device.api.get('/api/users/me'), 401, 'UNAUTHENTICATED');
    expectError(await device.api.post('/api/auth/refresh'), 401);
    expectError(await api.post('/api/auth/login', { ...body, password: PASSWORD }), 401);
    expectStatus(await api.post('/api/auth/login', { ...body, password: next.password }), 200);
  });

  it('sends nothing for an unknown email', async () => {
    const body = { email: 'nobody@x.test' };
    expectStatus(await stack.client().post('/api/auth/password-reset/request', body), 202);
    expect(await queuedEmails(stack, 'nobody@x.test')).toEqual([]);
  });
});

describe('devices', () => {
  it('lists every sign-in and marks the current one', async () => {
    const first = await newDevice(stack);
    const second = await signIn(stack, first.user, { ip: '127.0.0.9' });
    const { devices } = expectStatus<{ devices: { id: number; current: boolean; ip: string }[] }>(
      await second.api.get('/api/devices'),
      200,
    );
    expect(devices.map((d) => d.id).sort()).toEqual([first.sessionId, second.sessionId].sort());
    expect(devices.find((d) => d.current)?.id).toBe(second.sessionId);
    const notices = await queuedEmails(stack, first.user.email);
    expect(notices.map((n) => n.template)).toEqual(['newSignIn']);
  });

  it('signs out through the refresh cookie', async () => {
    const device = await newDevice(stack);
    expectStatus(await device.api.post('/api/auth/logout'), 204);
    expectError(await device.api.get('/api/users/me'), 401);
  });
});
