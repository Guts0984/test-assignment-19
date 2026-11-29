import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

/**
 * The device's local store: the replica of its chats and messages, the sync cursor and
 * the outbox of unsent messages. Records are validated when read back.
 */
export interface MessengerDb extends DBSchema {
  meta: { key: string; value: unknown };
  chats: { key: number; value: unknown };
  messages: { key: [number, number]; value: unknown; indexes: { chat: number } };
  outbox: { key: string; value: unknown };
}

export type LocalDb = IDBPDatabase<MessengerDb>;

export const openLocalDb = (name = 'messenger'): Promise<LocalDb> =>
  openDB<MessengerDb>(name, 1, {
    upgrade(db) {
      db.createObjectStore('meta');
      db.createObjectStore('chats');
      db.createObjectStore('messages').createIndex('chat', 'chatId');
      db.createObjectStore('outbox');
    },
  });

/** Forgets everything on this device, e.g. at sign-out. */
export const clearLocalDb = async (db: LocalDb): Promise<void> => {
  const tx = db.transaction(['meta', 'chats', 'messages', 'outbox'], 'readwrite');
  await Promise.all([
    tx.objectStore('meta').clear(),
    tx.objectStore('chats').clear(),
    tx.objectStore('messages').clear(),
    tx.objectStore('outbox').clear(),
    tx.done,
  ]);
};
