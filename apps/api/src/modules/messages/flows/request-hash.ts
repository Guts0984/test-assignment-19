import { createHash } from 'node:crypto';
import type { SendMessage } from '@messenger/shared/schemas/api/messages';

/** Identifies what was asked, so a reused client id with another body is noticed. */
export const requestHash = (chatId: number, input: SendMessage): Buffer<ArrayBuffer> => {
  const canonical = JSON.stringify([
    chatId,
    input.text ?? null,
    input.replyToSeq ?? null,
    input.forwardFrom ? [input.forwardFrom.chatId, input.forwardFrom.seq] : null,
    input.attachmentIds ?? [],
  ]);
  return Buffer.from(createHash('sha256').update(canonical).digest());
};
