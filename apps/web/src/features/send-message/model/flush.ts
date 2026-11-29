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

const exclusively = async (task: () => Promise<void>): Promise<void> => {
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    await navigator.locks.request('mf-outbox', task);
  } else {
    await task();
  }
};

/**
 * Sends the outbox in order, chat by chat. One run at a time, across tabs too; a call
 * during a run makes it start over, so nothing added meanwhile waits.
 */
export const createFlusher = (deps: FlushDeps) => {
  let running: Promise<void> | null = null;
  // Set by calls that arrive during a run; an object, as it changes across awaits.
  const asked: { again: boolean } = { again: false };
  const wanted = () => asked.again;
  const run = async () => {
    do {
      asked.again = false;
      if (!deps.online()) return;
      const stopped = new Set<number>();
      for (const entry of await deps.outbox.reload()) {
        if (entry.status !== 'sending' || stopped.has(entry.chatId)) continue;
        if (!(await sendOne(deps, entry))) stopped.add(entry.chatId);
      }
    } while (wanted());
  };
  return (): Promise<void> => {
    if (running) asked.again = true;
    running ??= exclusively(run).finally(() => (running = null));
    return running;
  };
};
