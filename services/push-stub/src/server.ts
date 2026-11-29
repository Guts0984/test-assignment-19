import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { UPSTREAM_KEEP_ALIVE_MS } from '@messenger/shared/rules/proxy';
import { issuePushToken } from '@messenger/shared/push/token';
import type { Env } from './config/env.schema';
import { handleControl, type Behaviour } from './control';
import { handlePush, type Delivery } from './deliver';
import { renderPage } from './domain/page';
import { send } from './http';
import { createStore } from './store';

export const createStubServer = (env: Env): Server => {
  const store = createStore(env.PUSH_STUB_DATA_DIR);
  const behaviour: Behaviour = {
    chaos: {
      enabled: env.PUSH_STUB_CHAOS,
      failEvery: env.PUSH_STUB_CHAOS_FAIL_EVERY,
      invalidRate: env.PUSH_STUB_CHAOS_INVALID_RATE,
      delayRate: env.PUSH_STUB_CHAOS_DELAY_RATE,
      delayMs: env.PUSH_STUB_CHAOS_DELAY_MS,
    },
    latencyMs: 0,
    failNext: { count: 0, how: 'error' },
  };
  const delivery: Delivery = {
    signingSecret: env.PUSH_SIGNING_SECRET,
    tokenSecret: env.PUSH_TOKEN_SECRET,
    store,
    behaviour,
    counter: { requests: 0 },
  };
  const control = { adminToken: env.PUSH_STUB_ADMIN_TOKEN, store, behaviour };
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://stub').pathname;
    const route = async (): Promise<void> => {
      if (request.method === 'POST' && path === '/push') {
        await handlePush(request, response, delivery);
      } else if (request.method === 'POST' && path === '/tokens') {
        // Device tokens for web clients.
        const token = issuePushToken(env.PUSH_TOKEN_SECRET, randomBytes(9).toString('base64url'));
        send(response, 201, { token });
      } else if (path === '/admin') {
        await handleControl(request, response, control);
      } else if (request.method === 'GET' && path === '/') {
        send(response, 200, renderPage(store.pushes()), 'text/html; charset=utf-8');
      } else if (request.method === 'GET' && path === '/health') {
        send(response, 200, { status: 'ok' });
      } else {
        send(response, 404, { error: 'not found' });
      }
    };
    route().catch(() => {
      if (!response.headersSent) send(response, 500, { error: 'push service failure' });
    });
  });
  server.keepAliveTimeout = UPSTREAM_KEEP_ALIVE_MS;
  server.headersTimeout = UPSTREAM_KEEP_ALIVE_MS + 1_000;
  return server;
};
