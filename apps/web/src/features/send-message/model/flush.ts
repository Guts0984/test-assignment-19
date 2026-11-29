import { nextSenderState } from '@messenger/shared/message-state/sender';
import type { Message } from '@messenger/shared/schemas/entities';
import { isApiFailure } from '../../../shared/api/fetcher';
import type { Outbox, OutboxEntry } from '../../../entities/outbox';

export interface SendApi {
  readonly upload: (blob: Blob, name: string) => Promise<number>;
  readonly send: (entry: OutboxEntry) => Promise<Message>;
}

export interface FlushDeps {
  readonly outbox: Outbox;
  readonly api: SendApi;
  /** Shows the stored message on this device. */
  readonly delivered: (message: Message) => Promise<void>;
  /** True when sync already showed this device the message. */
  readonly known: (chatId: number, clientMsgId: string) => boolean;
  readonly online: () => boolean;
  readonly retryIn: (ms: number) => void;
}

export type Failure =
  | { readonly kind: 'permanent'; readonly reason: string }
  | { readonly kind: 'transient'; readonly retryMs: number };

const RETRY_MS = 3000;

/**
 * The server refusing a message is final, except for what passes with time: rate
 * limits, an expired session, timeouts and server trouble. Network errors retry.
 */
export const classify = (error: unknown): Failure => {
  if (!isApiFailure(error)) return { kind: 'transient', retryMs: RETRY_MS };
  const { status } = error;
  const { code, message, retryAfterSeconds } = error.error;
  const passes =
    status >= 500 || status === 408 || status === 401 || (status === 429 && code !== 'SLOW_MODE');
  if (passes) {
    return { kind: 'transient', retryMs: (retryAfterSeconds ?? RETRY_MS / 1000) * 1000 };
  }
  const wait = retryAfterSeconds ? ` Wait ${retryAfterSeconds} s.` : '';
  return { kind: 'permanent', reason: `${message}.${wait}` };
};

const upload = async ({ outbox, api }: FlushDeps, entry: OutboxEntry): Promise<OutboxEntry> => {
  let current = entry;
  for (const file of entry.files) {
    const id = await api.upload(file.blob, file.name);
    // Saved after each file, so a reload does not upload it again.
    current = {
      ...current,
      files: current.files.slice(1),
      attachmentIds: [...current.attachmentIds, id],
    };
    await outbox.put(current);
  }
  return current;
};

/** Sends one entry. False means: stop sending to this chat for now. */
const sendOne = async (deps: FlushDeps, entry: OutboxEntry): Promise<boolean> => {
  const { outbox, api, delivered, known, retryIn } = deps;
  if (known(entry.chatId, entry.clientMsgId)) {
    await outbox.remove(entry.clientMsgId);
    return true;
  }
  try {
    const message = await api.send(await upload(deps, entry));
    await delivered(message);
    await outbox.remove(entry.clientMsgId);
    return true;
  } catch (error) {
    const failure = classify(error);
    if (failure.kind === 'transient') {
      retryIn(failure.retryMs);
      return false;
    }
    const latest = outbox.store.get().find((e) => e.clientMsgId === entry.clientMsgId) ?? entry;
    const status = nextSenderState(latest.status, 'reject') as 'failed';
    await outbox.put({ ...latest, status, error: failure.reason });
    return true;
  }
};

interface Lane {
  /** Asked for again during a run: it starts over, so nothing added meanwhile waits. */
  again: boolean;
  done: Promise<void>;
}

/** Sends the entries of one chat, oldest first, until one has to wait. */
const inOrder = async (deps: FlushDeps, chatId: number, lane: Lane): Promise<void> => {
  // A function, as the flag is set by other calls while this one waits.
  const wanted = (): boolean => lane.again;
  do {
    lane.again = false;
    const entries = await deps.outbox.reload();
    for (const entry of entries) {
      if (entry.chatId !== chatId || entry.status !== 'sending') continue;
      if (deps.online() && (await sendOne(deps, entry))) continue;
      // Sending resumes when the retry is due or the connection is back.
      lane.again = false;
      return;
    }
  } while (wanted());
};

/** One tab at a time sends to a chat. */
const exclusively = async (chatId: number, task: () => Promise<void>): Promise<void> => {
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    await navigator.locks.request(`mf-outbox-${chatId}`, task);
  } else {
    await task();
  }
};

/**
 * Sends the outbox, each chat in order and on its own: a slow or unanswered request
 * holds up its chat only, including for messages written while it is in progress.
 */
export const createFlusher = (deps: FlushDeps) => {
  const lanes = new Map<number, Lane>();
  const open = (chatId: number): Promise<void> => {
    const current = lanes.get(chatId);
    if (current) {
      current.again = true;
      return current.done;
    }
    const lane: Lane = { again: false, done: Promise.resolve() };
    lanes.set(chatId, lane);
    lane.done = exclusively(chatId, () => inOrder(deps, chatId, lane))
      .finally(() => lanes.delete(chatId))
      // Asked for after the last look at the outbox.
      .then(() => (lane.again ? open(chatId) : undefined));
    return lane.done;
  };
  return async (): Promise<void> => {
    if (!deps.online()) return;
    const waiting = (await deps.outbox.reload()).filter((entry) => entry.status === 'sending');
    await Promise.all([...new Set(waiting.map((entry) => entry.chatId))].map(open));
  };
};
