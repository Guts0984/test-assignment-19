import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Api } from '@messenger/load/infra/api';
import type { Pool } from 'pg';
import { env } from './config/env';
import { judge, type Row } from './domain/budget';
import { openListeners, type Listeners } from './infra/listeners';
import { memberEmails, signInAll } from './infra/people';

const BIG_CHAT = 1;
/** The people who write in turn; each stays far below the limit of 20 in 10 s. */
const SENDERS = 20;
const PAUSE_MS = 500;
const PATIENCE_MS = 30_000;

interface Sent {
  readonly id: string;
  readonly at: number;
  readonly responseMs: number;
}

const send = async (api: Api, id: string): Promise<Sent> => {
  const at = performance.now();
  const reply = await api.call('POST', `/api/chats/${BIG_CHAT}/messages`, {
    clientMsgId: id,
    text: 'big group measurement',
  });
  if (reply.status !== 200) throw new Error(`a send answered ${reply.status}`);
  return { id, at, responseMs: performance.now() - at };
};

const waitForAll = async (listeners: Listeners, sent: readonly Sent[]) => {
  const deadline = performance.now() + PATIENCE_MS;
  const waiting = () => sent.some((m) => listeners.copies(m.id) < listeners.count);
  while (waiting() && performance.now() < deadline) await sleep(100);
};

/** Every member online across both copies, several people writing at once. */
export const measureBigGroup = async (
  db: Pool,
  log: (line: string) => void,
): Promise<readonly Row[]> => {
  const emails = await memberEmails(db, BIG_CHAT, env.PERF_BIG_MEMBERS);
  if (emails.length < env.PERF_BIG_MEMBERS) {
    throw new Error(`the big group has only ${emails.length} seeded members`);
  }
  const people = await signInAll(env.PERF_BASE_URL, env.SEED_DEMO_PASSWORD, emails);
  log(`signed in ${people.length} members`);
  const listeners = await openListeners(env.PERF_BASE_URL, people);
  log(`${listeners.count} sockets joined`);
  const sent: Sent[] = [];
  const writers = people.slice(0, SENDERS);
  // PERF_BIG_CONCURRENCY messages leave at the same moment, twice a second on average.
  const together = env.PERF_BIG_CONCURRENCY;
  for (let at = 0; at < env.PERF_BIG_SENDS; at += together) {
    const batch = Array.from({ length: Math.min(together, env.PERF_BIG_SENDS - at) }, (_, i) => {
      const writer = writers[(at + i) % writers.length];
      if (!writer) throw new Error('nobody can write');
      return send(writer, randomUUID());
    });
    sent.push(...(await Promise.all(batch)));
    await sleep(PAUSE_MS * batch.length);
  }
  await waitForAll(listeners, sent);
  const missing = sent.reduce((sum, m) => sum + listeners.count - listeners.copies(m.id), 0);
  listeners.close();
  if (missing > 0) log(`${missing} live copies never arrived`);
  const complete = sent.filter((m) => listeners.copies(m.id) === listeners.count);
  const toAll = complete.map((m) => (listeners.lastAt(m.id) ?? 0) - m.at);
  const slowest = complete.length === sent.length ? toAll : [];
  return [
    judge({
      name: `Send into ${listeners.count} online members, ${together} at a time`,
      samples: sent.map((m) => m.responseMs),
      percentile: 'p99',
      limitMs: 200,
    }),
    judge({
      name: 'Delivery to the last online member',
      samples: slowest,
      percentile: 'p99',
      limitMs: 1000,
    }),
  ];
};
