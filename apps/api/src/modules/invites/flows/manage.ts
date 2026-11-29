import { limitRule } from '@messenger/shared/limits/sliding-window';
import { canManageGroup } from '@messenger/shared/permissions/group';
import type { CreatedInvite } from '@messenger/shared/schemas/api/chats';
import { apiError } from '../../../common/api-error';
import { digest, newToken } from '../../auth/secrets';
import { roleOf } from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { lockGroupAs } from '../../members/flows/guards';

const MAX_LIFETIME_MS = 366 * 86_400_000;

const asManager = (tx: Tx, chatId: number, userId: bigint) =>
  lockGroupAs(tx, chatId, userId, ({ member }) => canManageGroup(roleOf(member)));

interface Row {
  id: bigint;
  maxUses: number;
  uses: number;
  expiresAt: Date;
  revokedAt: Date | null;
}

const toInvite = (row: Row) => ({
  id: Number(row.id),
  maxUses: row.maxUses,
  uses: row.uses,
  expiresAt: row.expiresAt.toISOString(),
  revoked: row.revokedAt !== null,
});

/** The token is shown once; only its digest is stored. */
export const createInvite = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  input: { readonly maxUses: number; readonly expiresAt: string },
): Promise<CreatedInvite> => {
  const token = newToken();
  const expiresAt = new Date(input.expiresAt);
  const row = await transaction(deps, async (tx) => {
    await asManager(tx, chatId, userId);
    const now = await deps.clock.now();
    const lifetime = expiresAt.getTime() - now.getTime();
    if (lifetime <= 0 || lifetime > MAX_LIFETIME_MS) {
      const fields = { expiresAt: 'must be in the future, within a year' };
      throw apiError('VALIDATION_FAILED', { fields });
    }
    await deps.limiter.take({
      key: `invite-create:${userId}`,
      rule: limitRule(deps.env.LIMIT_INVITE_CREATE_MAX, deps.env.LIMIT_INVITE_CREATE_WINDOW_S),
      onFailure: 'closed',
    });
    return tx.invite.create({
      data: {
        chatId,
        creatorId: userId,
        tokenHash: digest(token),
        maxUses: input.maxUses,
        expiresAt,
        createdAt: now,
      },
    });
  });
  return { ...toInvite(row), token, url: `${deps.env.APP_PUBLIC_URL}/invite/${token}` };
};

export const listInvites = async (deps: Deps, userId: bigint, chatId: number) =>
  transaction(deps, async (tx) => {
    await asManager(tx, chatId, userId);
    const rows = await tx.invite.findMany({
      where: { chatId },
      orderBy: { id: 'desc' },
      take: 100,
    });
    return { invites: rows.map(toInvite) };
  });

export const revokeInvite = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  inviteId: number,
): Promise<void> => {
  await transaction(deps, async (tx) => {
    await asManager(tx, chatId, userId);
    if (!(await tx.invite.findFirst({ where: { id: inviteId, chatId } }))) {
      throw apiError('INVITE_INVALID');
    }
    await tx.invite.updateMany({
      where: { id: inviteId, revokedAt: null },
      data: { revokedAt: await deps.clock.now() },
    });
  });
};
