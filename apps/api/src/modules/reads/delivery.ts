import { recordChanges } from '@messenger/db/changes';
import { requireMember } from '../core/access';
import { transaction, type Deps, type Tx } from '../core/deps';

/** The slowest delivery still counted as one to a connected device. */
const LIVE_DELIVERY_MAX_MS = 30_000;

/**
 * Keeps the two best (seq, user) pairs of different users. Returns the row when it
 * changed. The sender's own devices therefore never mark a message delivered.
 */
const advance = (tx: Tx, chatId: number, userId: bigint, seq: number) => tx.$queryRaw<
  { top_seq: bigint; top_user: bigint; second_seq: bigint }[]
>`
  INSERT INTO chat_delivery AS d (chat_id, top_seq, top_user, second_seq)
  VALUES (${chatId}, ${seq}, ${userId}, 0)
  ON CONFLICT (chat_id) DO UPDATE SET
    top_seq = greatest(d.top_seq, excluded.top_seq),
    top_user = CASE WHEN excluded.top_seq > d.top_seq THEN excluded.top_user ELSE d.top_user END,
    second_seq = CASE
      WHEN excluded.top_user = d.top_user THEN d.second_seq
      WHEN excluded.top_seq > d.top_seq THEN d.top_seq
      ELSE greatest(d.second_seq, excluded.top_seq) END
  WHERE (excluded.top_user = d.top_user AND excluded.top_seq > d.top_seq)
     OR (excluded.top_user <> d.top_user AND excluded.top_seq > d.second_seq)
  RETURNING top_seq, top_user, second_seq`;

/** A device of `userId` has received the chat up to `seq`. Idempotent and monotonic. */
export const markDelivered = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  seq: number,
): Promise<void> => {
  const { chat, member } = await requireMember(deps.db, chatId, userId);
  const reached = Math.min(seq, Number(chat.lastSeq));
  if (reached <= Number(member.historyFromSeq)) return;
  const current = await deps.db.chatDelivery.findUnique({ where: { chatId } });
  // Almost every acknowledgement of a large group changes nothing: no transaction then.
  if (current && reached <= Number(current.secondSeq)) return;
  const changed = await transaction(deps, async (tx) => {
    const [row] = await advance(tx, chatId, userId, reached);
    if (!row) return null;
    const now = await deps.clock.now();
    await recordChanges(tx, now, { kind: 'delivery', chatId: BigInt(chatId) });
    if (!current || row.top_seq > current.topSeq) {
      const where = { chatId_seq: { chatId, seq: row.top_seq } };
      const message = await tx.message.findUnique({ where });
      if (message) {
        const latencyMs = Math.max(0, now.getTime() - message.createdAt.getTime());
        // A later acknowledgement measures how long the recipient was away.
        if (latencyMs <= LIVE_DELIVERY_MAX_MS) {
          await tx.deliverySample.create({ data: { sampledAt: now, latencyMs } });
        }
      }
    }
    return row;
  });
  if (!changed) return;
  deps.publisher.toChat(chatId, Number(chat.membershipEpoch), [
    {
      type: 'delivery',
      chatId,
      topSeq: Number(changed.top_seq),
      topUserId: Number(changed.top_user),
      secondSeq: Number(changed.second_seq),
    },
  ]);
};
