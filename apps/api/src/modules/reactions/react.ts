import { recordChanges } from '@messenger/db/changes';
import type { Message } from '@messenger/shared/schemas/entities';
import { apiError } from '../../common/api-error';
import { requireMember, requireMessage, requireWrite, type Message as Row } from '../core/access';
import { transaction, type Deps, type Tx } from '../core/deps';
import { broadcastMessage, viewerMessage } from '../entities/messages';

const adjust = (counts: Record<string, number>, from: string | null, to: string | null) => {
  const next = { ...counts };
  if (from) next[from] = (next[from] ?? 1) - 1;
  if (to) next[to] = (next[to] ?? 0) + 1;
  return Object.fromEntries(Object.entries(next).filter(([, count]) => count > 0));
};

/** Stores the choice and the counts; false when nothing changes. */
const apply = async (
  tx: Tx,
  message: Row,
  userId: bigint,
  emoji: string | null,
  now: Date,
): Promise<boolean> => {
  const key = { messageId_userId: { messageId: message.id, userId } };
  const current = (await tx.reaction.findUnique({ where: key }))?.emoji ?? null;
  if (current === emoji) return false;
  if (emoji === null) {
    await tx.reaction.delete({ where: key });
  } else {
    await tx.reaction.upsert({
      where: key,
      create: { messageId: message.id, userId, emoji, createdAt: now },
      update: { emoji, createdAt: now },
    });
  }
  const counts = adjust(message.reactionCounts as Record<string, number>, current, emoji);
  await tx.message.update({
    where: { id: message.id },
    data: { reactionCounts: counts, rev: { increment: 1 } },
  });
  return true;
};

/** One reaction per user and message; `null` removes it. Idempotent. */
export const react = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  seq: number,
  emoji: string | null,
): Promise<Message> => {
  const result = await transaction(deps, async (tx) => {
    const access = await requireMember(tx, chatId, userId, 'share');
    await requireWrite(tx, access);
    const found = await requireMessage(tx, access.member, seq);
    // Counts are a column of the message: its row lock serialises reactions.
    await tx.$queryRaw`SELECT 1 FROM messages WHERE id = ${found.id} FOR UPDATE`;
    const message = await tx.message.findUniqueOrThrow({ where: { id: found.id } });
    if (message.state === 'deleted') throw apiError('MESSAGE_DELETED');
    const now = await deps.clock.now();
    const changed = await apply(tx, message, userId, emoji, now);
    if (changed) {
      await recordChanges(
        tx,
        now,
        { kind: 'message', chatId: message.chatId, ref: message.seq },
        { kind: 'myReaction', userId, chatId: message.chatId, ref: message.seq },
      );
    }
    const latest = await tx.message.findUniqueOrThrow({ where: { id: found.id } });
    return { access, message: latest, changed };
  });
  if (result.changed) {
    deps.publisher.toChat(chatId, Number(result.access.chat.membershipEpoch), [
      { type: 'message', message: await broadcastMessage(deps.db, result.message) },
    ]);
    deps.publisher.hintUser(Number(userId));
  }
  return viewerMessage(deps.db, result.message, result.access.member);
};
