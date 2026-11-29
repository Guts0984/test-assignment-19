import type { IncomingMessage, ServerResponse } from 'node:http';
import { pushRequestSchema } from '@messenger/shared/push/request';
import { isSignedPush, SIGNATURE_HEADER, TIMESTAMP_HEADER } from '@messenger/shared/push/signature';
import { isIssuedPushToken } from '@messenger/shared/push/token';
import type { Behaviour } from './control';
import { fateOf, type Fate } from './domain/chaos';
import { parseJson, readText, send } from './http';
import type { Store } from './store';

export interface Delivery {
  readonly signingSecret: string;
  readonly tokenSecret: string;
  readonly store: Store;
  readonly behaviour: Behaviour;
  readonly counter: { requests: number };
}

const header = (request: IncomingMessage, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const nextFate = ({ behaviour, counter }: Delivery): Fate => {
  if (behaviour.failNext.count > 0) {
    behaviour.failNext = { ...behaviour.failNext, count: behaviour.failNext.count - 1 };
    return { kind: behaviour.failNext.how };
  }
  counter.requests += 1;
  return fateOf(behaviour.chaos, counter.requests, Math.random);
};

/** `POST /push`: verified, deduplicated by idempotency key, then shown. */
export const handlePush = async (
  request: IncomingMessage,
  response: ServerResponse,
  delivery: Delivery,
): Promise<void> => {
  const body = await readText(request);
  const signed =
    body !== null &&
    isSignedPush(
      delivery.signingSecret,
      {
        signature: header(request, SIGNATURE_HEADER),
        timestamp: header(request, TIMESTAMP_HEADER),
      },
      body,
      Date.now(),
    );
  if (!signed) {
    send(response, 401, { error: 'bad signature' });
    return;
  }
  const push = pushRequestSchema.safeParse(parseJson(body));
  if (!push.success) {
    send(response, 400, { error: 'bad request' });
    return;
  }
  const { token, idempotencyKey, chatId, text, count } = push.data;
  const { store, behaviour } = delivery;
  // A repeat of a shown push succeeds, whatever has happened to the token since.
  if (store.has(idempotencyKey)) {
    send(response, 200, { status: 'duplicate' });
    return;
  }
  if (!isIssuedPushToken(delivery.tokenSecret, token) || store.isInvalid(token)) {
    send(response, 410, { error: 'invalid token' });
    return;
  }
  const fate = nextFate(delivery);
  if (fate.kind === 'error') {
    send(response, 500, { error: 'push service failure' });
    return;
  }
  if (fate.kind === 'invalidate') {
    store.invalidate(token);
    send(response, 410, { error: 'invalid token' });
    return;
  }
  const receivedAt = new Date().toISOString();
  store.accept(idempotencyKey, { receivedAt, token, chatId, text, count });
  // Silence: accepted, but the sender never hears about it.
  if (fate.kind === 'silence') return;
  const wait = behaviour.latencyMs + fate.delayMs;
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  send(response, 200, { status: 'delivered' });
};
