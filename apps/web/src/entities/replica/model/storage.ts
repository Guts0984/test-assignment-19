import type { Change } from '@messenger/shared/schemas/changes';
import {
  emptySlot,
  emptyState,
  type ChatSlot,
  type DeviceState,
} from '@messenger/shared/sync/state';
import type { IDBPTransaction } from 'idb';
import type { LocalDb, MessengerDb } from '../../../shared/idb/database';
import { chatIdsOf, step } from './apply';
import {
  blocksSchema,
  cursorSchema,
  settingsSchema,
  slotRecordSchema,
  storedMessageSchema,
} from './records';

type Tx = IDBPTransaction<MessengerDb, ('meta' | 'chats' | 'messages')[], 'readwrite'>;

const readSlot = async (tx: Tx, chatId: number): Promise<ChatSlot> => {
  const record = slotRecordSchema.safeParse(await tx.objectStore('chats').get(chatId));
  if (!record.success) return emptySlot;
  const stored = await tx.objectStore('messages').index('chat').getAll(chatId);
  const messages = Object.fromEntries(
    stored.flatMap((raw) => {
      const message = storedMessageSchema.safeParse(raw);
      return message.success ? [[message.data.seq, message.data]] : [];
    }),
  );
  return { ...record.data, messages };
};

const writeSlot = async (tx: Tx, chatId: number, before: ChatSlot, after: ChatSlot) => {
  const { messages, ...record } = after;
  await tx.objectStore('chats').put(record, chatId);
  const store = tx.objectStore('messages');
  for (const message of Object.values(messages)) {
    if (before.messages[message.seq] !== message) {
      await store.put(message, [chatId, message.seq]);
    }
  }
  for (const seq of Object.keys(before.messages).map(Number)) {
    if (messages[seq] === undefined) await store.delete([chatId, seq]);
  }
};

const readMeta = async (tx: Tx, userId: number): Promise<DeviceState> => {
  const meta = tx.objectStore('meta');
  const cursor = cursorSchema.safeParse(await meta.get('cursor'));
  const blocks = blocksSchema.safeParse(await meta.get('blocks'));
  const settings = settingsSchema.safeParse(await meta.get('settings'));
  return {
    ...emptyState(userId),
    cursor: cursor.success ? cursor.data : 0,
    blocks: blocks.success ? blocks.data : {},
    settings: settings.success ? settings.data : null,
  };
};

const writeMeta = async (tx: Tx, state: DeviceState) => {
  const meta = tx.objectStore('meta');
  await meta.put(state.cursor, 'cursor');
  await meta.put(state.blocks, 'blocks');
  await meta.put(state.settings, 'settings');
};

const open = (db: LocalDb): Tx => db.transaction(['meta', 'chats', 'messages'], 'readwrite');

/**
 * Applies changes to what is stored, in one transaction with the cursor. Tabs share
 * the database; because the merge commutes, their writes converge in any order.
 */
export const persist = async (
  db: LocalDb,
  userId: number,
  changes: readonly Change[],
  cursor?: number,
): Promise<void> => {
  const tx = open(db);
  const meta = await readMeta(tx, userId);
  const ids = chatIdsOf(changes);
  const chats: Record<number, ChatSlot> = {};
  for (const id of ids) chats[id] = await readSlot(tx, id);
  const before = { ...meta, chats };
  const after = step(before, changes);
  for (const id of ids) {
    await writeSlot(tx, id, chats[id] ?? emptySlot, after.chats[id] ?? emptySlot);
  }
  await writeMeta(tx, { ...after, cursor: Math.max(after.cursor, cursor ?? 0) });
  await tx.done;
};

/** Remembers how far back the device's contiguous history of a chat now reaches. */
export const persistWindow = async (db: LocalDb, chatId: number, windowStart: number | null) => {
  const tx = open(db);
  const slot = await readSlot(tx, chatId);
  // The record schema leaves the messages out.
  await tx.objectStore('chats').put(slotRecordSchema.parse({ ...slot, windowStart }), chatId);
  await tx.done;
};

/** The stored replica, or null on a device that has never loaded. */
export const loadState = async (db: LocalDb, userId: number): Promise<DeviceState | null> => {
  const tx = open(db);
  if ((await tx.objectStore('meta').get('cursor')) === undefined) return null;
  const meta = await readMeta(tx, userId);
  const chats: Record<number, ChatSlot> = {};
  for (const id of await tx.objectStore('chats').getAllKeys()) chats[id] = await readSlot(tx, id);
  await tx.done;
  return { ...meta, chats };
};

/** Replaces the replica with a fresh snapshot. Unsent messages are kept. */
export const replaceState = async (db: LocalDb, state: DeviceState): Promise<void> => {
  const tx = open(db);
  await tx.objectStore('chats').clear();
  await tx.objectStore('messages').clear();
  for (const [id, slot] of Object.entries(state.chats)) {
    await writeSlot(tx, Number(id), emptySlot, slot);
  }
  await writeMeta(tx, state);
  await tx.done;
};
