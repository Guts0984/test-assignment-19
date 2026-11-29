import { z } from 'zod';
import { createStore, type Store } from '../../../shared/lib/store';
import type { LocalDb } from '../../../shared/idb/database';

const entrySchema = z.object({
  clientMsgId: z.uuid(),
  chatId: z.number(),
  text: z.string().optional(),
  replyToSeq: z.number().optional(),
  forwardFrom: z.object({ chatId: z.number(), seq: z.number() }).optional(),
  /** Files still to upload; their ids replace them once uploaded. */
  files: z.array(z.object({ name: z.string(), blob: z.instanceof(Blob) })),
  attachmentIds: z.array(z.number()),
  createdAt: z.number(),
  status: z.enum(['sending', 'failed']),
  error: z.string().optional(),
});

export type OutboxEntry = Readonly<z.infer<typeof entrySchema>>;

export interface Outbox {
  /** Unsent messages, oldest first. */
  readonly store: Store<readonly OutboxEntry[]>;
  readonly reload: () => Promise<readonly OutboxEntry[]>;
  readonly put: (entry: OutboxEntry) => Promise<void>;
  readonly remove: (clientMsgId: string) => Promise<void>;
}

const ordered = (entries: readonly OutboxEntry[]): OutboxEntry[] =>
  [...entries].sort(
    (a, b) => a.createdAt - b.createdAt || a.clientMsgId.localeCompare(b.clientMsgId),
  );

/**
 * Messages are written here before any network call, so they survive reloads and are
 * resent with the same client id.
 */
export const createOutbox = (db: LocalDb): Outbox => {
  const store = createStore<readonly OutboxEntry[]>([]);
  const reload = async () => {
    const records = await db.getAll('outbox');
    const entries = ordered(
      records.flatMap((record) => {
        const entry = entrySchema.safeParse(record);
        return entry.success ? [entry.data] : [];
      }),
    );
    store.set(entries);
    return entries;
  };
  return {
    store,
    reload,
    put: async (entry) => {
      await db.put('outbox', entry, entry.clientMsgId);
      store.set((all) =>
        ordered([...all.filter((e) => e.clientMsgId !== entry.clientMsgId), entry]),
      );
    },
    remove: async (clientMsgId) => {
      await db.delete('outbox', clientMsgId);
      store.set((all) => all.filter((entry) => entry.clientMsgId !== clientMsgId));
    },
  };
};
