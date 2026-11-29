import { randomUUID } from 'node:crypto';
import { enqueueJob } from '@messenger/db/outbox';
import { apiError } from '../../../common/api-error';
import { requireMember, requireMessage, requireWrite } from '../../core/access';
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

/** Copies nobody ended up using are removed after this long, even after a crash. */
const COPY_CLEANUP_MS = 3_600_000;

/**
 * Reads the source with the sender's own access: nothing unreadable can be copied.
 * Objects are copied only for someone who may write to the target, and a removal of the
 * copies is queued first: it deletes whatever no message came to own.
 */
export const readForwardSource = async (
  deps: Deps,
  userId: bigint,
  source: { chatId: number; seq: number },
  targetChatId: number,
): Promise<Forwarded> => {
  await requireWrite(deps.db, await requireMember(deps.db, targetChatId, userId));
  const { member } = await requireMember(deps.db, source.chatId, userId);
  const message = await requireMessage(deps.db, member, source.seq);
  if (message.state === 'deleted') throw apiError('MESSAGE_DELETED');
  const links = await deps.db.attachment.findMany({
    where: { messageId: message.id },
    orderBy: { position: 'asc' },
  });
  const sources = [];
  for (const link of links) {
    sources.push(await deps.db.storedFile.findUniqueOrThrow({ where: { id: link.fileId } }));
  }
  const planned = sources.map((file) => ({
    file,
    storageKey: `u${userId}/${randomUUID()}`,
    thumbnailKey: file.thumbnailKey ? `u${userId}/${randomUUID()}` : null,
  }));
  const keys = planned.flatMap((p) => [p.storageKey, ...(p.thumbnailKey ? [p.thumbnailKey] : [])]);
  if (keys.length > 0) {
    const now = await deps.clock.now();
    const later = new Date(now.getTime() + COPY_CLEANUP_MS);
    await enqueueJob(deps.db, 'fileDelete', { keys }, now, later);
  }
  const files = [];
  for (const { file, storageKey, thumbnailKey } of planned) {
    await deps.storage.copy(file.storageKey, storageKey);
    if (file.thumbnailKey && thumbnailKey) {
      await deps.storage.copy(file.thumbnailKey, thumbnailKey);
    }
    const { name, mime, size, kind, width, height } = file;
    files.push({ name, mime, size, kind, width, height, storageKey, thumbnailKey });
  }
  return { text: message.text, authorId: message.forwardedFromUserId ?? message.senderId, files };
};
