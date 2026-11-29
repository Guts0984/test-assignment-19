import type { Db } from '@messenger/db/client';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { Device } from '../../../apps/api/test/attacker/users';
import { assertState, openDb } from '../src/support/database';
import { crowd } from '../src/support/people';
import { concurrentWriters, inviteLimit, repeatedSend } from '../src/support/scenarios';

let db: Db;
let people: Device[];
beforeAll(async () => {
  db = openDb();
  people = await crowd(101, 300);
});
afterAll(() => db.$disconnect());

describe('ST:acceptance through nginx and both copies', () => {
  it('AC-03: 50 concurrent writers get gap-free numbers and see one order', async () => {
    await concurrentWriters(db, people.slice(0, 50));
  });

  it('AC-04: the same message sent ten times at once is stored once', async () => {
    await repeatedSend(db, people);
  });

  it('AC-09: a hundred joins on a link for fifty admit exactly fifty', async () => {
    const [owner, ...joiners] = people as [Device, ...Device[]];
    await inviteLimit(db, owner, joiners);
    await assertState(db);
  });
});
