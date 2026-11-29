import { enqueueJob } from '@messenger/db/outbox';
import type { Deps } from '../../infra/deps';
import { done, type Handler } from '../runner/handler';

export const fileDelete: Handler<'fileDelete'> = {
  run: async ({ db, storage }, { keys }) => {
    for (const key of keys) {
      const users = await db.storedFile.count({
        where: { OR: [{ storageKey: key }, { thumbnailKey: key }] },
      });
      // Removing an absent object succeeds, so a repeat is harmless.
      if (users === 0) await storage.remove(key);
    }
    return done;
  },
};

/** Removes uploads that were never attached to a message or used as a photo. */
export const sweepOrphans = async (deps: Deps): Promise<number> => {
  const { db, env, clock } = deps;
  const now = await clock.now();
  const before = new Date(now.getTime() - env.ORPHAN_UPLOAD_TTL_HOURS * 3_600_000);
  return db.$transaction(async (tx) => {
    const orphans = await tx.$queryRaw<{ storage_key: string; thumbnail_key: string | null }[]>`
      DELETE FROM files WHERE id IN (
        SELECT f.id FROM files f
        WHERE f.created_at < ${before}
          AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.file_id = f.id)
          AND NOT EXISTS (SELECT 1 FROM chats c WHERE c.photo_file_id = f.id)
        LIMIT 500 FOR UPDATE SKIP LOCKED)
      RETURNING storage_key, thumbnail_key`;
    const keys = orphans.flatMap((o) => [
      o.storage_key,
      ...(o.thumbnail_key ? [o.thumbnail_key] : []),
    ]);
    if (keys.length > 0) await enqueueJob(tx, 'fileDelete', { keys }, now);
    return orphans.length;
  });
};
