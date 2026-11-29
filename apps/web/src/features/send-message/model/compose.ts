import { isBlank } from '@messenger/shared/messages/text';
import { nextSenderState } from '@messenger/shared/message-state/sender';
import { uuid } from '../../../shared/lib/uuid';
import type { OutboxEntry } from '../../../entities/outbox';

export interface Draft {
  readonly chatId: number;
  readonly text: string;
  readonly replyToSeq?: number | undefined;
  readonly files: readonly File[];
}

export interface Limits {
  readonly maxBytes: number;
  readonly maxFiles: number;
}

/** Why a draft cannot be sent, or null. */
export const draftProblem = (draft: Draft, limits: Limits): string | null => {
  if (isBlank(draft.text) && draft.files.length === 0) return 'Write a message first';
  if (Array.from(draft.text.trim()).length > 4096) return 'The message is too long';
  if (draft.files.length > limits.maxFiles) return `Attach at most ${limits.maxFiles} files`;
  const big = draft.files.find((file) => file.size > limits.maxBytes);
  if (big) return `${big.name} is larger than ${Math.floor(limits.maxBytes / 1048576)} MB`;
  return draft.files.some((file) => file.size === 0) ? 'Empty files cannot be sent' : null;
};

export const toEntry = (draft: Draft, now: number): OutboxEntry => ({
  clientMsgId: uuid(),
  chatId: draft.chatId,
  ...(isBlank(draft.text) ? {} : { text: draft.text.trim() }),
  ...(draft.replyToSeq === undefined ? {} : { replyToSeq: draft.replyToSeq }),
  files: draft.files.map((file) => ({ name: file.name, blob: file })),
  attachmentIds: [],
  createdAt: now,
  status: 'sending',
});

/** A failed message goes back to sending with the same client id. */
export const retried = (entry: OutboxEntry): OutboxEntry => ({
  ...entry,
  error: undefined,
  status: nextSenderState(entry.status, 'retry') as 'sending',
});
