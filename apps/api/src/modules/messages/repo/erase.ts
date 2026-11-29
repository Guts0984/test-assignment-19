import { recordChanges } from '@messenger/db/changes';
import { Prisma } from '@messenger/db/client';
import { enqueueJob } from '@messenger/db/outbox';
import type { Chat, Message } from '../../core/access';
import type { Tx } from '../../core/deps';

const eraseFiles = async (tx: Tx, messageId: bigint, now: Date): Promise<void> => {
  const links = await tx.attachment.findMany({ where: { messageId } });
  const fileIds = links.map((link) => link.fileId);
  if (fileIds.length === 0) return;
  const files = await tx.storedFile.findMany({ where: { id: { in: fileIds } } });
  // Deleting the file rows cascades to the attachments.
  await tx.storedFile.deleteMany({ where: { id: { in: fileIds } } });
  const keys = files.flatMap((f) => [f.storageKey, ...(f.thumbnailKey ? [f.thumbnailKey] : [])]);
  await enqueueJob(tx, 'fileDelete', { keys }, now);
};

/**
 * Leaves a tombstone: text, quote digest, preview, reactions, mentions, pins and file
 * records go in this transaction, and a job removes the stored objects.
 */
export const eraseMessage = async (
  tx: Tx,
  chat: Chat,
  message: Message,
  now: Date,
): Promise<Message> => {
  await eraseFiles(tx, message.id, now);
  await tx.reaction.deleteMany({ where: { messageId: message.id } });
  await tx.mention.deleteMany({ where: { messageId: message.id } });
  const unpinned = await tx.pin.deleteMany({
    where: { chatId: message.chatId, seq: message.seq },
  });
  if (unpinned.count > 0) {
    await tx.chat.update({ where: { id: chat.id }, data: { rev: { increment: 1 } } });
    await recordChanges(tx, now, { kind: 'chat', chatId: chat.id });
  }
  await recordChanges(tx, now, { kind: 'message', chatId: message.chatId, ref: message.seq });
  return tx.message.update({
    where: { id: message.id },
    data: {
      state: 'deleted',
      text: null,
      requestHash: null,
      linkPreview: Prisma.DbNull,
      forwardedFromUserId: null,
      reactionCounts: {},
      version: { increment: 1 },
      rev: { increment: 1 },
      deletedAt: now,
    },
  });
};
