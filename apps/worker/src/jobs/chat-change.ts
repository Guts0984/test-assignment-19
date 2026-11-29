import { recordChanges } from '@messenger/db/changes';
import type { Prisma } from '@messenger/db/client';
import type { Deps } from '../infra/deps';

/** Records, inside the caller's transaction, that a message changed. */
export const messageChanged = async (
  tx: Prisma.TransactionClient,
  message: { chatId: bigint; seq: bigint },
  now: Date,
): Promise<void> => {
  await recordChanges(tx, now, { kind: 'message', chatId: message.chatId, ref: message.seq });
};

/** Asks connected members to fetch the change. */
export const announceChat = async (deps: Deps, chatId: bigint): Promise<void> => {
  const chat = await deps.db.chat.findUnique({ where: { id: chatId } });
  if (!chat) return;
  deps.announce({ type: 'hint', chatId: Number(chatId), epoch: Number(chat.membershipEpoch) });
};
