import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import sharp from 'sharp';
import { announceChat, messageChanged } from '../chat-change';
import { done, type Handler } from '../runner/handler';

const THUMBNAIL_SIDE = 320;
const MAX_PIXELS = 40_000_000;

/** A small WebP, or null for data that is not a decodable image of sane size. */
const thumbnail = async (source: Readable) => {
  const bytes = await buffer(source);
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS });
    const { width, height } = await image.metadata();
    const small = await image
      .rotate()
      .resize(THUMBNAIL_SIDE, THUMBNAIL_SIDE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    return { small, width, height };
  } catch {
    return null;
  }
};

export const imagePreview: Handler<'imagePreview'> = {
  run: async (deps, { fileId }) => {
    const { db, storage, clock } = deps;
    const file = await db.storedFile.findUnique({ where: { id: fileId } });
    if (!file || file.kind !== 'image' || file.thumbnailKey !== null) return done;
    const source = await storage.get(file.storageKey);
    if (!source) return done;
    const result = await thumbnail(source);
    if (!result) return done;
    const key = `${file.storageKey}.thumb`;
    await storage.put(key, result.small);
    const now = await clock.now();
    const chatId = await db.$transaction(async (tx) => {
      const updated = await tx.storedFile.updateMany({
        where: { id: file.id, thumbnailKey: null },
        data: { thumbnailKey: key, width: result.width, height: result.height },
      });
      if (updated.count === 0) return null;
      const link = await tx.attachment.findFirst({ where: { fileId: file.id } });
      if (!link) return null;
      const message = await tx.message.update({
        where: { id: link.messageId },
        data: { rev: { increment: 1 } },
      });
      await messageChanged(tx, message, now);
      return message.chatId;
    });
    // The file was erased while we worked: its thumbnail must not survive it.
    if (!(await db.storedFile.findUnique({ where: { id: file.id } }))) await storage.remove(key);
    if (chatId !== null) await announceChat(deps, chatId);
    return done;
  },
};
