import { enqueueJob } from '@messenger/db/outbox';
import { firstUrl } from '@messenger/shared/messages/text';
import type { SendMessage } from '@messenger/shared/schemas/api/messages';
import { apiError } from '../../../common/api-error';
import type { Env } from '../../../config/env.schema';
import type { Tx } from '../../core/deps';
import type { Forwarded } from '../flows/forward';
import { mentionedMembers } from '../flows/mentions';

export interface NewMessage {
  readonly userId: bigint;
  readonly chatId: number;
  readonly input: SendMessage;
  readonly hash: Buffer<ArrayBuffer>;
  readonly forwarded: Forwarded | null;
}

/** Files to attach: own, uploaded for messages and not attached anywhere yet. */
const ownFiles = async (tx: Tx, userId: bigint, ids: readonly number[]): Promise<bigint[]> => {
  if (ids.length === 0) return [];
  const wanted = ids.map(BigInt);
  // The orphan sweep skips locked rows, so a file cannot vanish before it is attached.
  await tx.$queryRaw`SELECT 1 FROM files WHERE id = ANY(${wanted}::bigint[]) FOR SHARE`;
  const usable = await tx.storedFile.count({
    where: { id: { in: wanted }, ownerId: userId, purpose: 'attachment' },
  });
  const taken = await tx.attachment.count({ where: { fileId: { in: wanted } } });
  if (usable !== wanted.length || taken > 0) {
    throw apiError('VALIDATION_FAILED', { fields: { attachmentIds: 'unknown file' } });
  }
  return wanted;
};

const copiedFiles = async (tx: Tx, userId: bigint, source: Forwarded, now: Date) => {
  const ids: bigint[] = [];
  for (const file of source.files) {
    const row = await tx.storedFile.create({
      data: { ...file, ownerId: userId, purpose: 'attachment', createdAt: now },
    });
    ids.push(row.id);
  }
  return ids;
};

const queuePreviews = async (tx: Tx, fileIds: readonly bigint[], now: Date): Promise<void> => {
  if (fileIds.length === 0) return;
  const images = await tx.storedFile.findMany({
    where: { id: { in: [...fileIds] }, kind: 'image', thumbnailKey: null },
  });
  for (const file of images) {
    await enqueueJob(tx, 'imagePreview', { fileId: Number(file.id) }, now);
  }
};

export interface Stored {
  readonly id: bigint;
  readonly seq: bigint;
}

/**
 * Takes the next seq from the chat row (already locked) and writes the message, its
 * change event, the fan-out job and the sender's last send time. One statement: every
 * round trip here is time the next sender of the chat waits.
 */
const write = async (
  tx: Tx,
  now: Date,
  text: string | null,
  { userId, chatId, input, hash, forwarded }: NewMessage,
): Promise<Stored> => {
  const [stored] = await tx.$queryRaw<Stored[]>`
    WITH chat AS (
      UPDATE chats SET last_seq = last_seq + 1, last_message_at = ${now}
      WHERE id = ${chatId} RETURNING id, last_seq
    ), message AS (
      INSERT INTO messages (chat_id, seq, sender_id, client_msg_id, request_hash, text,
        reply_to_seq, forwarded_from_user_id, created_at)
      SELECT id, last_seq, ${userId}, ${input.clientMsgId}::uuid, ${hash}, ${text}::text,
        ${input.replyToSeq ?? null}::bigint, ${forwarded?.authorId ?? null}::bigint, ${now}
      FROM chat RETURNING id, chat_id, seq
    ), sender AS (
      UPDATE memberships SET last_sent_at = ${now}
      WHERE chat_id = ${chatId} AND user_id = ${userId}
    ), change AS (
      INSERT INTO change_events (chat_id, kind, ref, created_at)
      SELECT chat_id, 'message', seq, ${now}::timestamptz FROM message
    ), fanout AS (
      INSERT INTO outbox (type, payload, created_at, run_at)
      SELECT 'messageFanout', jsonb_build_object('chatId', chat_id, 'seq', seq),
        ${now}::timestamptz, ${now}::timestamptz FROM message
    )
    SELECT id, seq FROM message`;
  if (!stored) throw new Error('the locked chat is gone');
  return stored;
};

export const insertMessage = async (
  tx: Tx,
  env: Env,
  now: Date,
  request: NewMessage,
): Promise<Stored> => {
  const { userId, chatId, input, forwarded } = request;
  const files = forwarded
    ? await copiedFiles(tx, userId, forwarded, now)
    : await ownFiles(tx, userId, input.attachmentIds ?? []);
  const text = forwarded ? forwarded.text : (input.text ?? null);
  const message = await write(tx, now, text, request);
  if (files.length > 0) {
    await tx.attachment.createMany({
      data: files.map((fileId, position) => ({ messageId: message.id, fileId, position })),
    });
  }
  // A forwarded text mentions nobody again.
  const mentions = forwarded
    ? []
    : await mentionedMembers(tx, BigInt(chatId), text, env.MENTIONS_MAX);
  if (mentions.length > 0) {
    await tx.mention.createMany({
      data: mentions.map((id) => ({ messageId: message.id, userId: id })),
    });
  }
  await queuePreviews(tx, files, now);
  if (text !== null && firstUrl(text)) {
    const job = { chatId, seq: Number(message.seq), version: 1 };
    await enqueueJob(tx, 'linkPreview', job, now);
  }
  return message;
};
