import { recordChanges } from '@messenger/db/changes';
import { canDeleteForEveryone } from '@messenger/shared/permissions/message';
import type { Role } from '@messenger/shared/permissions/roles';
import { unwrap } from '../../../common/api-error';
import { lockChat, requireMember, requireMessage, roleOf } from '../../core/access';
import { transaction, type Deps } from '../../core/deps';
import { broadcastMessage } from '../../entities/messages';
import { eraseMessage } from '../repo/erase';

/** Idempotent. Allowed even in a blocked chat: it only takes content away. */
export const deleteForEveryone = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  seq: number,
): Promise<void> => {
  const result = await transaction(deps, async (tx) => {
    await lockChat(tx, chatId);
    const { chat, member } = await requireMember(tx, chatId, userId, 'share');
    const found = await requireMessage(tx, member, seq);
    // Locked before anything attached to it is removed: a concurrent reaction or edit
    // either commits first and is erased too, or sees the tombstone.
    await tx.$queryRaw`SELECT 1 FROM messages WHERE id = ${found.id} FOR UPDATE`;
    const message = await tx.message.findUniqueOrThrow({ where: { id: found.id } });
    if (message.state === 'deleted') return null;
    const group = chat.type === 'group';
    const author = await tx.membership.findUnique({
      where: { chatId_userId: { chatId, userId: message.senderId } },
    });
    const now = await deps.clock.now();
    unwrap(
      canDeleteForEveryone({
        isAuthor: message.senderId === userId,
        actorRole: group ? roleOf(member) : null,
        authorRole: group && author && !author.removedAt ? (author.role as Role) : null,
        createdAt: message.createdAt,
        now,
        windowMs: deps.env.DELETE_WINDOW_HOURS * 3_600_000,
      }),
    );
    return { chat, erased: await eraseMessage(tx, chat, message, now) };
  });
  if (!result) return;
  const epoch = Number(result.chat.membershipEpoch);
  deps.publisher.toChat(chatId, epoch, [
    { type: 'message', message: await broadcastMessage(deps.db, result.erased) },
  ]);
  deps.publisher.hintChat(chatId, epoch);
};

/** "Delete for me": hides the message from all of the caller's devices only. */
export const deleteForMe = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  seq: number,
): Promise<void> => {
  await transaction(deps, async (tx) => {
    const { member } = await requireMember(tx, chatId, userId, 'share');
    const where = { userId, chatId: member.chatId, seq: BigInt(seq) };
    // Repeating the request is harmless.
    if (await tx.hiddenMessage.findUnique({ where: { userId_chatId_seq: where } })) return;
    await requireMessage(tx, member, seq);
    const added = await tx.hiddenMessage.createMany({ data: [where], skipDuplicates: true });
    if (added.count === 0) return;
    await recordChanges(tx, await deps.clock.now(), {
      kind: 'hidden',
      userId,
      chatId: where.chatId,
      ref: where.seq,
    });
  });
  deps.publisher.hintUser(Number(userId));
};
