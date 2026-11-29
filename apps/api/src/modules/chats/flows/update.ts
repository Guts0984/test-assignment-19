import { recordChanges } from '@messenger/db/changes';
import { enqueueJob } from '@messenger/db/outbox';
import { canManageGroup } from '@messenger/shared/permissions/group';
import type { updateChatSchema } from '@messenger/shared/schemas/api/chats';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { roleOf, type Chat } from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { lockGroupAs } from '../../members/flows/guards';

type Update = z.infer<typeof updateChatSchema>;

/** A new photo must be the actor's own upload; the replaced one is erased. */
const replacePhoto = async (
  tx: Tx,
  chat: Chat,
  actorId: bigint,
  fileId: number | null,
  now: Date,
): Promise<void> => {
  if (fileId !== null) {
    const file = await tx.storedFile.findFirst({
      where: { id: fileId, ownerId: actorId, purpose: 'chatPhoto', kind: 'image' },
    });
    const taken = await tx.chat.count({ where: { photoFileId: fileId, id: { not: chat.id } } });
    if (!file || taken > 0) {
      throw apiError('VALIDATION_FAILED', { fields: { photoFileId: 'unknown image' } });
    }
  }
  if (chat.photoFileId === null || chat.photoFileId === BigInt(fileId ?? 0)) return;
  const old = await tx.storedFile.delete({ where: { id: chat.photoFileId } });
  const keys = [old.storageKey, ...(old.thumbnailKey ? [old.thumbnailKey] : [])];
  await enqueueJob(tx, 'fileDelete', { keys }, now);
};

export const updateChat = async (
  deps: Deps,
  actorId: bigint,
  chatId: number,
  update: Update,
): Promise<void> => {
  const slow = update.slowModeSeconds;
  if (slow !== undefined && slow > deps.env.SLOW_MODE_MAX_SECONDS) {
    throw apiError('VALIDATION_FAILED', { fields: { slowModeSeconds: 'too long' } });
  }
  const epoch = await transaction(deps, async (tx) => {
    const { chat } = await lockGroupAs(tx, chatId, actorId, ({ member }) =>
      canManageGroup(roleOf(member)),
    );
    const now = await deps.clock.now();
    const { photoFileId, ...settings } = update;
    if (photoFileId !== undefined) await replacePhoto(tx, chat, actorId, photoFileId, now);
    await tx.chat.update({
      where: { id: chatId },
      data: {
        ...(settings.title === undefined ? {} : { title: settings.title }),
        ...(settings.historyVisible === undefined
          ? {}
          : { historyVisible: settings.historyVisible }),
        ...(slow === undefined ? {} : { slowModeSeconds: slow }),
        ...(photoFileId === undefined ? {} : { photoFileId }),
        rev: { increment: 1 },
      },
    });
    await recordChanges(tx, now, { kind: 'chat', chatId: chat.id });
    return Number(chat.membershipEpoch);
  });
  deps.publisher.hintChat(chatId, epoch);
};
