import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { ChaosSettings } from './domain/chaos';
import { parseJson, readText, send } from './http';
import type { Store } from './store';

const commandSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('chaos'), enabled: z.boolean() }),
  z.object({ command: z.literal('invalidate'), token: z.string() }),
  z.object({ command: z.literal('latency'), ms: z.number().int().min(0) }),
  z.object({
    command: z.literal('failNext'),
    count: z.number().int().min(0),
    how: z.enum(['error', 'silence']),
  }),
  z.object({ command: z.literal('clear') }),
]);

/** Behaviour that tests may change while the service runs. */
export interface Behaviour {
  chaos: ChaosSettings;
  latencyMs: number;
  failNext: { count: number; how: 'error' | 'silence' };
}

const authorised = (request: IncomingMessage, token: string): boolean => {
  const given = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/** Test control: protected by the admin token. */
export const handleControl = async (
  request: IncomingMessage,
  response: ServerResponse,
  context: { readonly adminToken: string; readonly store: Store; readonly behaviour: Behaviour },
): Promise<void> => {
  const { adminToken, store, behaviour } = context;
  if (!authorised(request, adminToken)) {
    send(response, 401, { error: 'unauthorised' });
    return;
  }
  if (request.method === 'GET') {
    send(response, 200, { pushes: store.pushes() });
    return;
  }
  const command = commandSchema.safeParse(parseJson((await readText(request)) ?? ''));
  if (!command.success) {
    send(response, 400, { error: 'unknown command' });
    return;
  }
  const { data } = command;
  if (data.command === 'chaos') behaviour.chaos = { ...behaviour.chaos, enabled: data.enabled };
  if (data.command === 'invalidate') store.invalidate(data.token);
  if (data.command === 'latency') behaviour.latencyMs = data.ms;
  if (data.command === 'failNext') behaviour.failNext = { count: data.count, how: data.how };
  if (data.command === 'clear') store.clear();
  send(response, 200, { ok: true });
};
