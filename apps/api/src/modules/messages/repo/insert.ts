import { enqueueJob } from '@messenger/db/outbox';
import type { SendMessage } from '@messenger/shared/schemas/api/messages';
import { apiError } from '../../../common/api-error';
import type { Env } from '../../../config/env.schema';
import type { Message } from '../../core/access';
import type { Tx } from '../../core/deps';
import type { Forwarded } from '../flows/forward';
import { mentionedMembers } from '../flows/mentions';

export interface NewMessage {
  readonly userId: bigint;
  readonly chatId: number;
  readonly input: SendMessage;
  readonly hash: Buffer<ArrayBuffer>;
  readonly forwarded: Forwarded | null;
}

/** Files to attach: own, uploaded for messages and not attached anywhere yet. */
const ownFiles = async (tx: Tx, userId: bigint, ids: readonly number[]): Promise<bigint[]> => {
  if (ids.length === 0) return [];
  const wanted = ids.map(BigInt);
  // The orphan sweep skips locked rows, so a file cannot vanish before it is attached.
  await tx.$queryRaw`SELECT 1 FROM files WHERE id = ANY(${wanted}::bigint[]) FOR SHARE`;
  const usable = await tx.storedFile.count({
    where: { id: { in: wanted }, ownerId: userId, purpose: 'attachment' },
  });
  const taken = await tx.attachment.count({ where: { fileId: { in: wanted } } });
  if (usable !== wanted.length || taken > 0) {
    throw apiError('VALIDATION_FAILED', { fields: { attachmentIds: 'unknown file' } });
  }
  return wanted;
};

const copiedFiles = async (tx: Tx, userId: bigint, source: Forwarded, now: Date) => {
  const ids: bigint[] = [];
  for (const file of source.files) {
    const row = await tx.storedFile.create({
      data: { ...file, ownerId: userId, purpose: 'attachment', createdAt: now },
    });
    ids.push(row.id);
  }
  return ids;
};

const queuePreviews = async (tx: Tx, fileIds: readonly bigint[], now: Date): Promise<void> => {
  if (fileIds.length === 0) return;
  const images = await tx.storedFile.findMany({
    where: { id: { in: [...fileIds] }, kind: 'image', thumbnailKey: null },
  });
  for (const file of images) {
    await enqueueJob(tx, 'imagePreview', { fileId: Number(file.id) }, now);
  }
};

/** Takes the next seq from the chat row (already locked) and writes the message. */
export const insertMessage = async (
  tx: Tx,
  env: Env,
  now: Date,
  { userId, chatId, input, hash, forwarded }: NewMessage,
): Promise<Message> => {
  const files = forwarded
    ? await copiedFiles(tx, userId, forwarded, now)
    : await ownFiles(tx, userId, input.attachmentIds ?? []);
  const text = forwarded ? forwarded.text : (input.text ?? null);
  const { lastSeq } = await tx.chat.update({
    where: { id: chatId },
    data: { lastSeq: { increment: 1 }, lastMessageAt: now },
    select: { lastSeq: true },
  });
  const message = await tx.message.create({
    data: {
      chatId,
      seq: lastSeq,
      senderId: userId,
      clientMsgId: input.clientMsgId,
      requestHash: hash,
      text,
      replyToSeq: input.replyToSeq ?? null,
      forwardedFromUserId: forwarded?.authorId ?? null,
      createdAt: now,
    },
  });
  if (files.length > 0) {
    await tx.attachment.createMany({
      data: files.map((fileId, position) => ({ messageId: message.id, fileId, position })),
    });
  }
  // A forwarded text mentions nobody again.
  const mentions = forwarded
    ? []
    : await mentionedMembers(tx, message.chatId, text, env.MENTIONS_MAX);
  if (mentions.length > 0) {
    await tx.mention.createMany({
      data: mentions.map((id) => ({ messageId: message.id, userId: id })),
    });
  }
  await tx.membership.update({
    where: { chatId_userId: { chatId, userId } },
    data: { lastSentAt: now },
  });
  await queuePreviews(tx, files, now);
  return message;
};
