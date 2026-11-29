import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { enqueueJob } from '@messenger/db/outbox';
import type { Uploaded } from '@messenger/shared/schemas/api/files';
import { apiError } from '../../../common/api-error';
import { transaction, type Deps } from '../../core/deps';
import { safeName, sniff } from '../domain/sniff';

/**
 * Reads a body of at most `max` bytes; one more byte is refused. A somewhat longer body
 * is still consumed, so the sender receives the refusal; a far longer one is cut off.
 */
export const readBody = async (request: IncomingMessage, max: number): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max * 2) throw apiError('PAYLOAD_TOO_LARGE');
    if (size <= max) chunks.push(chunk);
  }
  if (size > max) throw apiError('PAYLOAD_TOO_LARGE');
  return Buffer.concat(chunks);
};

export const upload = async (
  deps: Deps,
  userId: bigint,
  input: { readonly name: string; readonly purpose: 'attachment' | 'chatPhoto' },
  body: Buffer,
): Promise<Uploaded> => {
  if (body.length === 0) {
    throw apiError('VALIDATION_FAILED', { fields: { file: 'the file is empty' } });
  }
  const type = sniff(body);
  if (input.purpose === 'chatPhoto' && type.kind !== 'image') {
    throw apiError('UNSUPPORTED_MEDIA_TYPE');
  }
  const storageKey = `u${userId}/${randomUUID()}`;
  await deps.storage.put(storageKey, body).catch(() => {
    throw apiError('SERVICE_UNAVAILABLE');
  });
  const name = safeName(input.name);
  const file = await transaction(deps, async (tx) => {
    const now = await deps.clock.now();
    const row = await tx.storedFile.create({
      data: {
        ownerId: userId,
        storageKey,
        name,
        ...type,
        size: body.length,
        purpose: input.purpose,
        createdAt: now,
      },
    });
    // Group photos are shown at once, so they get their thumbnail right away.
    if (input.purpose === 'chatPhoto') {
      await enqueueJob(tx, 'imagePreview', { fileId: Number(row.id) }, now);
    }
    return row;
  });
  return { fileId: Number(file.id), name, ...type, size: body.length };
};
