import type { Db } from '@messenger/db/client';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { Device } from '../../../apps/api/test/attacker/users';
import { flushRedis, killService, startService, waitForStack } from '../src/support/compose';
import { assertState, openDb } from '../src/support/database';
import { crowd } from '../src/support/people';
import {
  concurrentWriters,
  editAgainstDelete,
  inviteLimit,
  repeatedSend,
  type Fault,
} from '../src/support/scenarios';

let db: Db;
let people: Device[];
beforeAll(async () => {
  db = openDb();
  people = await crowd(101, 500);
});
afterAll(async () => {
  startService('api2');
  await db.$disconnect();
});

/** What can happen to the stack while requests are in flight. */
const FAULTS: readonly (readonly [string, Fault])[] = [
  [
    'kill -9 of one api copy',
    async () => {
      killService('api2');
      await waitForStack();
    },
  ],
  [
    'FLUSHALL',
    () => {
      flushRedis();
      flushRedis();
    },
  ],
  [
    'a Redis restart',
    () => {
      killService('redis');
      startService('redis');
    },
  ],
];

describe.each(FAULTS)('ST:invariants-faults under %s', (_, fault) => {
  const heal = () => {
    startService('redis');
    startService('api2');
  };

  it('keeps message numbers gap free and the order shared', async () => {
    await concurrentWriters(db, people.slice(0, 30), fault);
    heal();
  });

  it('stores a repeated message once', async () => {
    await repeatedSend(db, people, fault);
    heal();
  });

  it('keeps the invite limit exact', async () => {
    const [owner, ...joiners] = people as [Device, ...Device[]];
    await inviteLimit(db, owner, joiners, fault);
    heal();
  });

  it('lets delete win over edit, and leaves all stored state consistent', async () => {
    await editAgainstDelete(db, people, fault);
    heal();
    await assertState(db);
  });
});
