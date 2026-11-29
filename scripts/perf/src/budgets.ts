import { inBatches } from '@messenger/load/infra/batches';
import type { Api } from '@messenger/load/infra/api';
import { bootstrapSchema } from '@messenger/shared/schemas/api/messages';
import { syncPageSchema } from '@messenger/shared/schemas/changes';
import type { Pool } from 'pg';
import { env } from './config/env';
import { judge, type Row } from './domain/budget';
import { addActivity } from './infra/activity';
import { memberEmails, signInAll, timed } from './infra/people';

const BIG_CHAT = 1;
const DEMO = ['alice', 'bob', 'carol', 'dave', 'erin'].map((name) => `${name}@seed.test`);
/** A word of the seed vocabulary, a prefix, a phrase and a word nobody wrote. */
const TERMS = ['meeting', 'tomor', 'review please', 'kalodri', 'zzzyqx'];
const SYNC_CHANGES = 5000;
const SYNC_ROUNDS = 20;

/** `count` requests, PERF_CONCURRENCY at a time, spread over the signed-in users. */
const sample = async (
  people: readonly Api[],
  count: number,
  path: (i: number) => string,
): Promise<readonly number[]> =>
  inBatches(
    Array.from({ length: count }, (_, i) => i),
    env.PERF_CONCURRENCY,
    async (i) => {
      const api = people[i % people.length];
      if (!api) throw new Error('nobody is signed in');
      return (await timed(api, path(i))).ms;
    },
  );

const lastSeq = async (db: Pool, chatId: number): Promise<number> => {
  const found = await db.query<{ last_seq: string }>('SELECT last_seq FROM chats WHERE id = $1', [
    chatId,
  ]);
  return Number(found.rows[0]?.last_seq ?? 0);
};

/** The time to fetch every page of what one device missed. */
const syncRounds = async (db: Pool, api: Api, userEmail: string): Promise<readonly number[]> => {
  const start = bootstrapSchema.parse((await timed(api, '/api/sync/bootstrap')).body).cursor;
  const chat = await db.query<{ id: string }>(
    `SELECT c.id FROM chats c JOIN memberships m ON m.chat_id = c.id AND m.removed_at IS NULL
     JOIN users u ON u.id = m.user_id
     WHERE u.email = $1 AND c.type = 'group' AND c.id <> $2 ORDER BY c.id LIMIT 1`,
    [userEmail, BIG_CHAT],
  );
  await addActivity(db, Number(chat.rows[0]?.id), SYNC_CHANGES);
  const rounds: number[] = [];
  for (let round = 0; round < SYNC_ROUNDS; round += 1) {
    let cursor = start;
    let received = 0;
    let total = 0;
    for (let more = true; more;) {
      const reply = await timed(api, `/api/sync?cursor=${cursor}`);
      const page = syncPageSchema.parse(reply.body);
      if (page.reset) throw new Error('the sync answered with a reset');
      total += reply.ms;
      received += page.changes.length;
      cursor = page.cursor;
      more = page.hasMore;
    }
    if (received < SYNC_CHANGES / 2) throw new Error(`only ${received} changes arrived`);
    rounds.push(total);
  }
  return rounds;
};

export const measureBudgets = async (db: Pool): Promise<readonly Row[]> => {
  const others = await memberEmails(db, BIG_CHAT, 40);
  const emails = [...new Set([...DEMO, ...others])];
  const people = await signInAll(env.PERF_BASE_URL, env.SEED_DEMO_PASSWORD, emails);
  const demo = people.slice(0, DEMO.length);
  const newest = await lastSeq(db, BIG_CHAT);
  const n = env.PERF_SAMPLES;
  const feed = `/api/chats/${BIG_CHAT}/messages`;
  const anywhere = (i: number) => 1 + ((i * 7919) % newest);
  const results = [
    judge({
      name: 'Chat list with counters',
      samples: await sample(people, n, () => '/api/chats'),
      percentile: 'p95',
      limitMs: 150,
    }),
    ...(await inBatches(
      [
        { name: 'Feed page, newest', path: () => feed },
        { name: 'Feed page, older', path: (i: number) => `${feed}?before=${anywhere(i)}` },
        { name: 'Feed page, jump', path: (i: number) => `${feed}?around=${anywhere(i)}` },
      ],
      1,
      async ({ name, path }) =>
        judge({ name, samples: await sample(people, n, path), percentile: 'p95', limitMs: 100 }),
    )),
    ...(await inBatches(TERMS, 1, async (term) =>
      judge({
        name: `Search "${term}"`,
        samples: await sample(demo, Math.ceil(n / TERMS.length), () => {
          return `/api/search?q=${encodeURIComponent(term)}`;
        }),
        percentile: 'p95',
        limitMs: 300,
      }),
    )),
  ];
  const [first] = people;
  if (!first) throw new Error('nobody is signed in');
  return [
    ...results,
    judge({
      name: `Sync after an hour offline (${SYNC_CHANGES} changes)`,
      samples: await syncRounds(db, first, DEMO[0] ?? ''),
      percentile: 'p95',
      limitMs: 1000,
    }),
  ];
};
