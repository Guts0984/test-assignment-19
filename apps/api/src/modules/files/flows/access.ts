import type { StoredFile } from '@messenger/db/client';
import { apiError } from '../../../common/api-error';
import { requireMember, requireMessage } from '../../core/access';
import type { Tx } from '../../core/deps';

/**
 * A file is readable through the message that carries it (membership, history, not
 * hidden), as a photo of one's chat, or by its uploader while it is unused.
 */
export const requireFileAccess = async (
  tx: Tx,
  userId: bigint,
  fileId: number,
): Promise<StoredFile> => {
  const file = await tx.storedFile.findUnique({ where: { id: fileId } });
  if (!file) throw apiError('FILE_NOT_FOUND');
  const refuse = () => {
    throw apiError('FILE_NOT_FOUND');
  };
  const link = await tx.attachment.findFirst({ where: { fileId } });
  if (link) {
    const message = await tx.message.findUniqueOrThrow({ where: { id: link.messageId } });
    const { member } = await requireMember(tx, Number(message.chatId), userId).catch(refuse);
    await requireMessage(tx, member, Number(message.seq)).catch(refuse);
    return file;
  }
  const chat = await tx.chat.findFirst({ where: { photoFileId: fileId } });
  if (chat) {
    await requireMember(tx, Number(chat.id), userId).catch(refuse);
    return file;
  }
  if (file.ownerId !== userId) refuse();
  return file;
};
