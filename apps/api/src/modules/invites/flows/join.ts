import { limitRule } from '@messenger/shared/limits/sliding-window';
import { apiError } from '../../../common/api-error';
import { digest } from '../../auth/secrets';
import { lockChat } from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { addToChat } from '../../members/flows/membership';

const findInvite = async (tx: Tx, token: string) => {
  const invite = await tx.invite.findUnique({ where: { tokenHash: digest(token) } });
  if (!invite || invite.revokedAt) throw apiError('INVITE_INVALID');
  return invite;
};

/** Why a link cannot be used now, as an error. */
const refuseUnusable = (invite: { expiresAt: Date; uses: number; maxUses: number }, now: Date) => {
  if (now >= invite.expiresAt) throw apiError('INVITE_EXPIRED');
  if (invite.uses >= invite.maxUses) throw apiError('INVITE_EXHAUSTED');
};

export const previewInvite = async (deps: Deps, userId: bigint, token: string) => {
  const invite = await findInvite(deps.db, token);
  const chat = await deps.db.chat.findUniqueOrThrow({ where: { id: invite.chatId } });
  const member = await deps.db.membership.findUnique({
    where: { chatId_userId: { chatId: chat.id, userId } },
  });
  const alreadyMember = member !== null && member.removedAt === null;
  if (!alreadyMember) refuseUnusable(invite, await deps.clock.now());
  return {
    chatId: Number(chat.id),
    title: chat.title ?? '',
    memberCount: chat.memberCount,
    alreadyMember,
  };
};

/**
 * Takes one use with a conditional update in the same transaction as the membership,
 * so the limit holds however many people click at once. Members consume nothing.
 */
const redeem = async (deps: Deps, tx: Tx, userId: bigint, token: string) => {
  const found = await findInvite(tx, token);
  const chat = await lockChat(tx, Number(found.chatId));
  if (chat.archivedAt) throw apiError('INVITE_INVALID');
  const member = await tx.membership.findUnique({
    where: { chatId_userId: { chatId: chat.id, userId } },
  });
  if (member && !member.removedAt) return { chat, joined: false };
  if (member?.removedReason === 'removed') throw apiError('REMOVED_FROM_GROUP');
  const now = await deps.clock.now();
  const [used] = await tx.$queryRaw<{ id: bigint }[]>`
    UPDATE invites SET uses = uses + 1
    WHERE id = ${found.id} AND uses < max_uses AND expires_at > ${now} AND revoked_at IS NULL
    RETURNING id`;
  if (!used) {
    refuseUnusable(await tx.invite.findUniqueOrThrow({ where: { id: found.id } }), now);
    throw apiError('INVITE_INVALID');
  }
  const max = deps.env.GROUP_MAX_MEMBERS;
  const { periodId } = await addToChat(tx, chat, userId, 'member', max, now);
  await tx.inviteUse.create({ data: { inviteId: found.id, userId, periodId, joinedAt: now } });
  return { chat, joined: true };
};

export const joinByInvite = async (deps: Deps, userId: bigint, token: string): Promise<number> => {
  await deps.limiter.take({
    key: `invite-join:${userId}`,
    rule: limitRule(deps.env.LIMIT_INVITE_JOIN_MAX, deps.env.LIMIT_INVITE_JOIN_WINDOW_S),
    onFailure: 'closed',
  });
  const { chat, joined } = await transaction(deps, (tx) => redeem(deps, tx, userId, token));
  const chatId = Number(chat.id);
  if (joined) {
    await deps.publisher.joined(chatId, [Number(userId)]);
    deps.publisher.hintChat(chatId, Number(chat.membershipEpoch));
  }
  return chatId;
};
