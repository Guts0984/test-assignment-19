import type { SeedChat } from '../domain/chats';
import type { CopyValue } from '../domain/copy-format';
import { chatMessages, type SeedMessage } from '../domain/messages';

type Row = readonly CopyValue[];

export interface TableLoad {
  readonly table: string;
  readonly columns: readonly string[];
  readonly rows: (message: SeedMessage) => readonly Row[];
}

const counts = (message: SeedMessage): string => {
  const result: Record<string, number> = {};
  for (const { emoji } of message.reactions) result[emoji] = (result[emoji] ?? 0) + 1;
  return JSON.stringify(result);
};

/** Tables filled from the message stream, parents first. */
export const MESSAGE_TABLES: readonly TableLoad[] = [
  {
    table: 'messages',
    columns: [
      'id',
      'chat_id',
      'seq',
      'sender_id',
      'client_msg_id',
      'text',
      'state',
      'version',
      'rev',
      'reply_to_seq',
      'reaction_counts',
      'created_at',
      'edited_at',
      'deleted_at',
    ],
    rows: (m) => [
      [
        m.id,
        m.chatId,
        m.seq,
        m.senderId,
        m.clientMsgId,
        m.text,
        m.state,
        m.version,
        m.version,
        m.replyToSeq,
        counts(m),
        m.createdAt,
        m.state === 'edited' ? m.changedAt : null,
        m.state === 'deleted' ? m.changedAt : null,
      ],
    ],
  },
  {
    // A file takes the id of its only message.
    table: 'files',
    columns: [
      'id',
      'owner_id',
      'storage_key',
      'name',
      'mime',
      'size',
      'kind',
      'purpose',
      'created_at',
    ],
    rows: (m) =>
      m.attachment === null
        ? []
        : [
            [
              m.id,
              m.senderId,
              m.attachment.key,
              m.attachment.name,
              m.attachment.mime,
              Buffer.byteLength(m.attachment.body),
              m.attachment.kind,
              'attachment',
              m.createdAt,
            ],
          ],
  },
  {
    table: 'attachments',
    columns: ['message_id', 'file_id', 'position'],
    rows: (m) => (m.attachment === null ? [] : [[m.id, m.id, 0]]),
  },
  {
    table: 'reactions',
    columns: ['message_id', 'user_id', 'emoji', 'created_at'],
    rows: (m) => m.reactions.map((r) => [m.id, r.userId, r.emoji, m.createdAt]),
  },
  {
    table: 'mentions',
    columns: ['message_id', 'user_id'],
    rows: (m) => m.mentions.map((userId) => [m.id, userId]),
  },
];

export function* messageTableRows(
  load: TableLoad,
  chats: readonly SeedChat[],
  seed: number,
  anchor: Date,
): Iterable<Row> {
  for (const chat of chats) {
    for (const message of chatMessages(chat, seed, anchor)) yield* load.rows(message);
  }
}

/** Splits chats into groups of similar message volume, one per connection. */
export const partition = (
  chats: readonly SeedChat[],
  parts: number,
): readonly (readonly SeedChat[])[] => {
  const buckets = Array.from({ length: parts }, () => ({ size: 0, chats: [] as SeedChat[] }));
  for (const chat of [...chats].sort((a, b) => b.messageCount - a.messageCount)) {
    const smallest = buckets.reduce((a, b) => (b.size < a.size ? b : a));
    smallest.size += chat.messageCount;
    smallest.chats.push(chat);
  }
  return buckets.map((bucket) => bucket.chats.sort((a, b) => a.id - b.id));
};
