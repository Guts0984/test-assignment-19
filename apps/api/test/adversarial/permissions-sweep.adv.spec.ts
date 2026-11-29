import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { newDevice } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

/** Every route that works without a session. A new public route must be added here. */
const PUBLIC = new Set([
  'GET /api/health',
  // Authorised by its signed link and the file cookie.
  'GET /api/files/{fileId}/content',
  'POST /api/auth/register',
  'POST /api/auth/confirm',
  'POST /api/auth/login',
  'POST /api/auth/refresh',
  'POST /api/auth/logout',
  'POST /api/auth/password-reset/request',
  'POST /api/auth/password-reset/confirm',
]);

const routes = async () => {
  const { paths } = (await stack.client().get('/docs-json')).body as {
    paths: Record<string, Record<string, unknown>>;
  };
  return Object.entries(paths).flatMap(([path, operations]) =>
    Object.keys(operations).map((method) => ({
      method: method.toUpperCase(),
      template: path,
      path: path.replace(/\{\w+\}/g, '1'),
    })),
  );
};

describe('route sweep', () => {
  it('requires a session on every route except the public list', async () => {
    const all = await routes();
    expect(all.length).toBeGreaterThan(15);
    const open: string[] = [];
    for (const { method, path, template } of all) {
      const reply = await stack.client().request(method, path);
      if (PUBLIC.has(`${method} ${template}`)) continue;
      if (reply.status !== 401) open.push(`${method} ${template}: ${reply.status}`);
      else expectError(reply, 401, 'UNAUTHENTICATED');
    }
    expect(open).toEqual([]);
  });

  it('refuses ordinary users on every moderation route', async () => {
    const user = await newDevice(stack);
    const moderation = (await routes()).filter((r) => r.path.startsWith('/api/moderation'));
    expect(moderation.length).toBeGreaterThan(2);
    for (const { method, path } of moderation) {
      expectError(await user.api.request(method, path), 403, 'FORBIDDEN');
    }
  });
});
