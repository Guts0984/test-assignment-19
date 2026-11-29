import { randomUUID } from 'node:crypto';
import type { Db } from '@messenger/db/client';
import type { CreatedInvite } from '@messenger/shared/schemas/api/chats';
import type { Message } from '@messenger/shared/schemas/entities';
import { burst } from '../../../../apps/api/test/attacker/burst';
import {
  createGroup,
  edit,
  messagePath,
  remove,
  send,
} from '../../../../apps/api/test/attacker/chats';
import { expectStatus, type Device } from '../../../../apps/api/test/attacker/users';
import { expect } from 'vitest';
import { insist } from './retry';

/** Called while the scenario's requests are in flight. */
export type Fault = () => Promise<void> | void;
const none: Fault = () => undefined;

const post = (from: Device, chatId: number, clientMsgId: string) =>
  insist(() => from.api.post(`/api/chats/${chatId}/messages`, { clientMsgId, text: 'concurrent' }));

const stored = (db: Db, chatId: number) =>
  db.message.findMany({ where: { chatId }, orderBy: { seq: 'asc' } });

/** AC-03: everyone writes at once; numbers are gap free and everyone sees one order. */
export const concurrentWriters = async (db: Db, writers: readonly Device[], fault = none) => {
  const [owner, ...others] = writers as [Device, ...Device[]];
  const chatId = await createGroup(owner, others);
  const sending = burst(writers.length, async (n) => {
    const writer = writers[n] as Device;
    const sent: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const reply = await post(writer, chatId, randomUUID());
      sent.push(expectStatus<{ message: Message }>(reply, 200).message.seq);
    }
    return sent;
  });
  await fault();
  const seqs = (await sending).flat().sort((a, b) => a - b);
  const total = writers.length * 4;
  expect(seqs).toEqual(Array.from({ length: total }, (_, i) => i + 1));
  const rows = await stored(db, chatId);
  expect(rows.map((row) => Number(row.seq))).toEqual(seqs);
  const views = await Promise.all(
    writers.slice(0, 5).map(async (device) => {
      const reply = await insist(() =>
        device.api.get(`/api/chats/${chatId}/messages?after=0&limit=100`),
      );
      return expectStatus<{ messages: Message[] }>(reply, 200).messages.map((m) => m.id);
    }),
  );
  for (const view of views) expect(view).toEqual(views[0]);
};

/** AC-04: one message sent ten times at once is one message. */
export const repeatedSend = async (db: Db, writers: readonly Device[], fault = none) => {
  const [owner, other] = writers as [Device, Device];
  const chatId = await createGroup(owner, [other]);
  const id = randomUUID();
  const sending = burst(10, () => post(owner, chatId, id));
  await fault();
  const answers = (await sending).map((r) => expectStatus<{ message: Message }>(r, 200).message);
  expect(new Set(answers.map((m) => `${m.id}:${m.seq}`)).size).toBe(1);
  expect(await stored(db, chatId)).toHaveLength(1);
};

/** AC-09: a link for fifty admits exactly fifty of a hundred. */
export const inviteLimit = async (
  db: Db,
  owner: Device,
  joiners: readonly Device[],
  fault = none,
) => {
  const chatId = await createGroup(owner, []);
  const created = await owner.api.post(`/api/chats/${chatId}/invites`, {
    maxUses: 50,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const { token } = expectStatus<CreatedInvite>(created, 201);
  const joining = burst(joiners.length, (n) =>
    insist(() => (joiners[n] as Device).api.post(`/api/invites/${token}/join`)),
  );
  await fault();
  const replies = await joining;
  expect(replies.filter((r) => r.status === 200)).toHaveLength(50);
  expect(replies.filter((r) => r.status === 410)).toHaveLength(joiners.length - 50);
  expect(await db.membership.count({ where: { chatId, removedAt: null } })).toBe(51);
};

/** INV-5: an edit racing a delete ends deleted, with nothing of the text left. */
export const editAgainstDelete = async (db: Db, writers: readonly Device[], fault = none) => {
  const [owner, other] = writers as [Device, Device];
  const chatId = await createGroup(owner, [other]);
  const sent = await Promise.all(Array.from({ length: 10 }, () => send(owner, chatId, 'text')));
  const racing = Promise.all(
    sent.flatMap(({ seq }) => [
      insist(() => edit(owner, chatId, seq, 'edited')),
      insist(() => remove(owner, chatId, seq)),
    ]),
  );
  await fault();
  await racing;
  // A delete cut by the fault is repeated; deleting twice is the same as once.
  for (const { seq } of sent) {
    await insist(() => owner.api.del(`${messagePath(chatId, seq)}?scope=everyone`));
  }
  const rows = await stored(db, chatId);
  expect(rows.map((row) => [row.state, row.text])).toEqual(sent.map(() => ['deleted', null]));
};
