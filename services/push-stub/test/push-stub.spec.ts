import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from '@messenger/shared/env/parse-env';
import { signPush, SIGNATURE_HEADER, TIMESTAMP_HEADER } from '@messenger/shared/push/signature';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env.schema';
import { createStubServer } from '../src/server';

const secret = (name: string) => `${name}-`.repeat(8);
const directory = mkdtempSync(join(tmpdir(), 'push-stub-'));
const parsed = parseEnv(envSchema, {
  PUSH_SIGNING_SECRET: secret('sign'),
  PUSH_TOKEN_SECRET: secret('token'),
  PUSH_STUB_ADMIN_TOKEN: secret('admin'),
  PUSH_STUB_DATA_DIR: directory,
});
if (!parsed.ok) throw new Error(parsed.error);
const env = parsed.value;

const start = async () => {
  const server = createStubServer(env);
  await new Promise<void>((done) => server.listen(0, done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, url };
};
let stub: Awaited<ReturnType<typeof start>>;
beforeAll(async () => {
  stub = await start();
});
afterAll(() => {
  stub.server.close();
  stub.server.closeAllConnections();
  rmSync(directory, { recursive: true, force: true });
});

const issue = async () =>
  ((await (await fetch(`${stub.url}/tokens`, { method: 'POST' })).json()) as { token: string })
    .token;

const push = (
  body: object,
  options: { secret?: string; at?: number; headers?: Record<string, string> } = {},
) => {
  const text = JSON.stringify(body);
  const at = String(options.at ?? Date.now());
  return fetch(`${stub.url}/push`, {
    method: 'POST',
    body: text,
    headers: options.headers ?? {
      [TIMESTAMP_HEADER]: at,
      [SIGNATURE_HEADER]: signPush(options.secret ?? env.PUSH_SIGNING_SECRET, at, text),
    },
    signal: AbortSignal.timeout(500),
  });
};
const admin = (command: object) =>
  fetch(`${stub.url}/admin`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.PUSH_STUB_ADMIN_TOKEN}` },
    body: JSON.stringify(command),
  });
const message = (token: string, key: string, text = 'hi') => ({
  token,
  idempotencyKey: key,
  chatId: 3,
  text,
  count: 1,
});
const page = async () => (await fetch(stub.url)).text();

describe('push stub', () => {
  it('refuses bad, missing and stale signatures', async () => {
    const body = message(await issue(), 'sig');
    expect((await push(body, { secret: secret('other') })).status).toBe(401);
    expect((await push(body, { headers: {} })).status).toBe(401);
    expect((await push(body, { at: Date.now() - 3_600_000 })).status).toBe(401);
    expect(await page()).not.toContain('Device ');
  });

  it('shows a push once per idempotency key, also after a restart', async () => {
    const body = message(await issue(), 'once', 'only-once-text');
    expect((await push(body)).status).toBe(200);
    expect((await push(body)).status).toBe(200);
    stub.server.close();
    stub.server.closeAllConnections();
    stub = await start();
    expect(await (await push(body)).json()).toEqual({ status: 'duplicate' });
    expect((await page()).split('only-once-text')).toHaveLength(2);
  });

  it('refuses tokens it did not issue or declared invalid', async () => {
    expect((await push(message('pt1.forged.signature', 'f'))).status).toBe(410);
    const token = await issue();
    await admin({ command: 'invalidate', token });
    expect((await push(message(token, 'dead'))).status).toBe(410);
  });

  it('keeps a push whose answer got lost, so the retry is a duplicate', async () => {
    const body = message(await issue(), 'lost', 'lost-answer');
    await admin({ command: 'failNext', count: 1, how: 'silence' });
    await expect(push(body)).rejects.toThrow();
    expect(await (await push(body)).json()).toEqual({ status: 'duplicate' });
    await admin({ command: 'failNext', count: 1, how: 'error' });
    const failed = message(await issue(), 'err', 'errored');
    expect((await push(failed)).status).toBe(500);
    expect(await page()).not.toContain('errored');
    expect((await push(failed)).status).toBe(200);
  });

  it('protects its control endpoint and rejects junk', async () => {
    expect((await fetch(`${stub.url}/admin`)).status).toBe(401);
    expect((await admin({ command: 'format-disk' })).status).toBe(400);
    expect((await push({ token: 'x' })).status).toBe(400);
    expect((await fetch(`${stub.url}/nope`)).status).toBe(404);
  });
});
