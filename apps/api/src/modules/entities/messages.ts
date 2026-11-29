import type { Message as Row } from '@messenger/db/client';
import { snippetOf } from '@messenger/shared/messages/text';
import { linkPreviewSchema, type Message } from '@messenger/shared/schemas/entities';
import type { Tx } from '../core/deps';
import { messagesByRef } from './refs';

/** Whose eyes the quotes are for. Null omits quote snippets: valid for every member. */
export type Viewer = {
  readonly userId: bigint;
  /** history_from_seq per chat id. */
  readonly historyFrom: ReadonlyMap<bigint, bigint>;
} | null;

const key = (chatId: bigint, seq: bigint): string => `${chatId}:${seq}`;

const quotedMessages = async (tx: Tx, rows: readonly Row[], viewer: Viewer) => {
  const wanted = rows.flatMap((row) =>
    row.replyToSeq === null ? [] : [{ chatId: row.chatId, seq: row.replyToSeq }],
  );
  const found = await messagesByRef(tx, wanted, null);
  const shown = viewer ? await messagesByRef(tx, wanted, viewer.userId) : found;
  const visible = new Set(shown.map((row) => row.id));
  return new Map(
    found.map((row) => [key(row.chatId, row.seq), { row, hidden: !visible.has(row.id) }]),
  );
};

const attachmentsOf = async (tx: Tx, messageIds: bigint[]) => {
  const links = await tx.attachment.findMany({
    where: { messageId: { in: messageIds } },
    orderBy: { position: 'asc' },
  });
  if (links.length === 0) return [];
  const files = await tx.storedFile.findMany({
    where: { id: { in: links.map((link) => link.fileId) } },
  });
  const byId = new Map(files.map((file) => [file.id, file]));
  return links.flatMap((link) => {
    const file = byId.get(link.fileId);
    if (!file) return [];
    const attachment = {
      fileId: Number(file.id),
      name: file.name,
      mime: file.mime,
      size: Number(file.size),
      kind: file.kind as 'image' | 'file',
      width: file.width,
      height: file.height,
      hasThumbnail: file.thumbnailKey !== null,
    };
    return [{ messageId: link.messageId, attachment }];
  });
};

/** The client-facing form of stored messages, in the order given. */
export const hydrateMessages = async (
  tx: Tx,
  rows: readonly Row[],
  viewer: Viewer,
): Promise<Message[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [quoted, attachments, mentions] = await Promise.all([
    quotedMessages(tx, rows, viewer),
    attachmentsOf(tx, ids),
    tx.mention.findMany({ where: { messageId: { in: ids } }, orderBy: { userId: 'asc' } }),
  ]);
  const people = new Set(
    [...rows, ...[...quoted.values()].map((q) => q.row)].flatMap((row) => [
      row.senderId,
      row.forwardedFromUserId ?? row.senderId,
    ]),
  );
  const users = await tx.user.findMany({
    where: { id: { in: [...people] } },
    select: { id: true, username: true },
  });
  const names = new Map(users.map((user) => [user.id, user.username]));
  const name = (id: bigint) => names.get(id) ?? 'unknown';

  const quoteOf = (row: Row): Message['replyTo'] => {
    if (row.replyToSeq === null) return null;
    const seq = Number(row.replyToSeq);
    const target = quoted.get(key(row.chatId, row.replyToSeq));
    // A broadcast reaches people with different histories: it names nobody.
    const visible =
      target !== undefined &&
      viewer !== null &&
      !target.hidden &&
      row.replyToSeq > (viewer.historyFrom.get(row.chatId) ?? 0n);
    if (!visible) return { seq, senderId: null, senderName: null, snippet: null };
    const { senderId, text } = target.row;
    return {
      seq,
      senderId: Number(senderId),
      senderName: name(senderId),
      snippet: text === null ? null : snippetOf(text),
    };
  };

  return rows.map((row) => ({
    id: Number(row.id),
    chatId: Number(row.chatId),
    seq: Number(row.seq),
    senderId: Number(row.senderId),
    senderName: name(row.senderId),
    clientMsgId: row.clientMsgId,
    text: row.text,
    state: row.state as Message['state'],
    version: row.version,
    rev: Number(row.rev),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    replyTo: quoteOf(row),
    forwardedFrom:
      row.forwardedFromUserId === null
        ? null
        : { userId: Number(row.forwardedFromUserId), username: name(row.forwardedFromUserId) },
    attachments: attachments.filter((a) => a.messageId === row.id).map((a) => a.attachment),
    reactions: row.reactionCounts as Record<string, number>,
    mentions: mentions.filter((m) => m.messageId === row.id).map((m) => Number(m.userId)),
    linkPreview: linkPreviewSchema.nullable().catch(null).parse(row.linkPreview),
  }));
};

/** One message as broadcast to a whole chat. */
export const broadcastMessage = async (tx: Tx, row: Row): Promise<Message> => {
  const [message] = await hydrateMessages(tx, [row], null);
  if (!message) throw new Error('message vanished');
  return message;
};

export const viewerMessage = async (
  tx: Tx,
  row: Row,
  member: { userId: bigint; historyFromSeq: bigint },
): Promise<Message> => {
  const historyFrom = new Map([[row.chatId, member.historyFromSeq]]);
  const [message] = await hydrateMessages(tx, [row], { userId: member.userId, historyFrom });
  if (!message) throw new Error('message vanished');
  return message;
};
