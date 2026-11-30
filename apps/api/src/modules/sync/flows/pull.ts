import type { Bootstrap } from '@messenger/shared/schemas/api/messages';
import type { SyncPage } from '@messenger/shared/schemas/changes';
import type { Auth } from '../../../common/auth';
import { apiError } from '../../../common/api-error';
import type { Deps } from '../../core/deps';
import { countAfter, feedAfter, prunedUpTo, sequenceChanges } from '../repo/feed';
import { hydrate } from './hydrate';
import { emptyPlan, planFor, wantChat } from './plan';

const rememberIssued = async (deps: Deps, sessionId: bigint, pos: number): Promise<void> => {
  await deps.db.session.updateMany({
    where: { id: sessionId, issuedPos: { lt: pos } },
    data: { issuedPos: pos },
  });
};

const reload: SyncPage = { reset: true, changes: [], cursor: 0, hasMore: false };

/**
 * Everything after the cursor, a page at a time, or the order to reload: when more
 * changes were missed than allowed, or the oldest missed one is too old.
 */
export const pull = async (deps: Deps, auth: Auth, cursor: number): Promise<SyncPage> => {
  const { db, env, clock } = deps;
  const head = await sequenceChanges(db);
  const session = await db.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
  // A position this device was never given is forged or belongs to someone else.
  if (cursor > Number(session.issuedPos)) throw apiError('SYNC_CURSOR_INVALID');
  // Changes after it may be gone: what was missed can no longer be told.
  if (cursor < (await prunedUpTo(db))) return reload;
  const size = env.SYNC_PAGE_SIZE;
  const rows = await feedAfter(db, auth.userId, cursor, head, size + 1);
  const oldest = rows[0];
  const now = await clock.now();
  const maxAge = env.SYNC_MAX_AGE_DAYS * 86_400_000;
  if (oldest && now.getTime() - oldest.created_at.getTime() > maxAge) return reload;
  // The head distance bounds the count, so short gaps need no counting.
  const max = env.SYNC_MAX_CHANGES;
  const mayExceed = head - cursor > max && rows.length > 0;
  if (mayExceed && (await countAfter(db, auth.userId, cursor, head, max + 1)) > max) {
    return reload;
  }
  const page = rows.slice(0, size);
  const hasMore = rows.length > size;
  const next = hasMore ? Number(page.at(-1)?.pos ?? head) : head;
  // Most pulls find nothing new: they end here, without looking anything else up.
  const changes =
    page.length === 0
      ? []
      : await hydrate(db, planFor(page), {
          userId: auth.userId,
          head,
          maxReceiptMembers: env.READ_RECEIPT_MAX_MEMBERS,
        });
  if (BigInt(next) > session.issuedPos) await rememberIssued(deps, auth.sessionId, next);
  return { reset: false, changes, cursor: next, hasMore };
};

/** The current state of every chat. The cursor is read first, so replay is safe. */
export const bootstrap = async (deps: Deps, auth: Auth): Promise<Bootstrap> => {
  const { db, env } = deps;
  const head = await sequenceChanges(db);
  const plan = emptyPlan();
  const members = await db.membership.findMany({
    where: { userId: auth.userId, removedAt: null },
    select: { chatId: true },
  });
  for (const member of members) wantChat(plan, member.chatId);
  const blocks = await db.block.findMany({ where: { blockerId: auth.userId } });
  for (const block of blocks) plan.blocks.add(block.blockedId);
  plan.settings = true;
  const changes = await hydrate(db, plan, {
    userId: auth.userId,
    head,
    maxReceiptMembers: env.READ_RECEIPT_MAX_MEMBERS,
  });
  await rememberIssued(deps, auth.sessionId, head);
  return { cursor: head, changes };
};
