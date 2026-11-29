import type { Membership } from '@messenger/db/client';
import type { Change } from '@messenger/shared/schemas/changes';
import type { Tx } from '../../core/deps';
import { lastMessageRows } from '../../entities/chats';
import { hydrateMessages } from '../../entities/messages';
import { messagesByRef } from '../../entities/refs';
import type { Plan, SeqRef } from './plan';

type Members = ReadonlyMap<bigint, Membership>;

/** Refs the user may see now: current chats, within history, not hidden for them. */
const visibleRows = (tx: Tx, userId: bigint, members: Members, refs: readonly SeqRef[]) => {
  const readable = refs.filter((ref) => {
    const member = members.get(ref.chatId);
    return member !== undefined && ref.seq > member.historyFromSeq;
  });
  return messagesByRef(tx, readable, userId);
};

export const messageChanges = async (
  tx: Tx,
  userId: bigint,
  members: Members,
  plan: Plan,
): Promise<Change[]> => {
  const rows = await visibleRows(tx, userId, members, [...plan.messages.values()]);
  const lasts = await lastMessageRows(
    tx,
    userId,
    [...plan.lastMessages].filter((chatId) => members.has(chatId)),
  );
  const unique = new Map([...rows, ...lasts].map((row) => [row.id, row]));
  const historyFrom = new Map(
    [...members.values()].map((m) => [m.chatId, m.historyFromSeq] as const),
  );
  const messages = await hydrateMessages(tx, [...unique.values()], { userId, historyFrom });
  const changes: Change[] = messages
    .sort((a, b) => a.chatId - b.chatId || a.seq - b.seq)
    .map((message) => ({ type: 'message', message }));

  for (const { chatId, seq } of plan.hidden.values()) {
    if (!members.has(chatId)) continue;
    changes.push({ type: 'messageHidden', chatId: Number(chatId), seq: Number(seq) });
  }
  const reacted = await visibleRows(tx, userId, members, [...plan.myReactions.values()]);
  const mine = await tx.reaction.findMany({
    where: { userId, messageId: { in: reacted.map((row) => row.id) } },
  });
  for (const row of reacted) {
    changes.push({
      type: 'myReaction',
      chatId: Number(row.chatId),
      seq: Number(row.seq),
      emoji: mine.find((reaction) => reaction.messageId === row.id)?.emoji ?? null,
      rev: Number(row.rev),
    });
  }
  return changes;
};
