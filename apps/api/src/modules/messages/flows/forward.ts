import { randomUUID } from 'node:crypto';
import { apiError } from '../../../common/api-error';
import { requireMember, requireMessage } from '../../core/access';
import type { Deps } from '../../core/deps';

export interface Forwarded {
  readonly text: string | null;
  readonly authorId: bigint;
  /** File rows to create: the forwarded message owns its own copies. */
  readonly files: readonly {
    storageKey: string;
    thumbnailKey: string | null;
    name: string;
    mime: string;
    size: bigint;
    kind: string;
    width: number | null;
    height: number | null;
  }[];
}

/** Reads the source with the sender's own access: nothing unreadable can be copied. */
export const readForwardSource = async (
  deps: Deps,
  userId: bigint,
  source: { chatId: number; seq: number },
): Promise<Forwarded> => {
  const { member } = await requireMember(deps.db, source.chatId, userId);
  const message = await requireMessage(deps.db, member, source.seq);
  if (message.state === 'deleted') throw apiError('MESSAGE_DELETED');
  const links = await deps.db.attachment.findMany({
    where: { messageId: message.id },
    orderBy: { position: 'asc' },
  });
  const files = [];
  for (const link of links) {
    const file = await deps.db.storedFile.findUniqueOrThrow({ where: { id: link.fileId } });
    const copy = async (key: string) => {
      const target = `u${userId}/${randomUUID()}`;
      await deps.storage.copy(key, target);
      return target;
    };
    const { name, mime, size, kind, width, height } = file;
    files.push({
      name,
      mime,
      size,
      kind,
      width,
      height,
      storageKey: await copy(file.storageKey),
      thumbnailKey: file.thumbnailKey ? await copy(file.thumbnailKey) : null,
    });
  }
  return { text: message.text, authorId: message.forwardedFromUserId ?? message.senderId, files };
};
