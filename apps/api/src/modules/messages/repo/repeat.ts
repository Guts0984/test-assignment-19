import { apiError } from '../../../common/api-error';
import type { Access, Message } from '../../core/access';
import type { Tx } from '../../core/deps';

export interface Repeat {
  readonly message: Message;
  readonly access: Access;
  /** True for a message stored by this very call. */
  readonly fresh: boolean;
}

/**
 * The message this client id already produced. Another chat or another body under the
 * same id is a conflict. A deleted message keeps no digest to compare against.
 */
export const findRepeat = async (
  tx: Tx,
  senderId: bigint,
  clientMsgId: string,
  chatId: number,
  hash: Buffer,
): Promise<Repeat | null> => {
  const message = await tx.message.findUnique({
    where: { senderId_clientMsgId: { senderId, clientMsgId } },
  });
  if (!message) return null;
  const sameBody = message.requestHash === null || hash.equals(Buffer.from(message.requestHash));
  if (message.chatId !== BigInt(chatId) || !sameBody) throw apiError('IDEMPOTENCY_CONFLICT');
  // A sender removed since still learns the seq of their own message.
  const member = await tx.membership.findUniqueOrThrow({
    where: { chatId_userId: { chatId, userId: senderId } },
  });
  const chat = await tx.chat.findUniqueOrThrow({ where: { id: chatId } });
  return { message, access: { chat, member }, fresh: false };
};
