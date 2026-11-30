import { limitRule } from '@messenger/shared/limits/sliding-window';
import { slowModeWaitMs } from '@messenger/shared/permissions/chat';
import type { SendMessage } from '@messenger/shared/schemas/api/messages';
import type { Message } from '@messenger/shared/schemas/entities';
import { apiError, isApiError } from '../../../common/api-error';
import {
  lockChatRow,
  requireMember,
  requireMessage,
  requireWrite,
  roleOf,
  type Access,
} from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { broadcastMessage, viewerMessage } from '../../entities/messages';
import { insertMessage } from '../repo/insert';
import { findRepeat, type Repeat } from '../repo/repeat';
import { readForwardSource, type Forwarded } from './forward';
import { requestHash } from './request-hash';

interface Request {
  readonly userId: bigint;
  readonly chatId: number;
  readonly input: SendMessage;
  readonly hash: Buffer<ArrayBuffer>;
}

type Outcome =
  | Repeat
  /** Stored by this very call. */
  | { readonly fresh: true; readonly id: bigint; readonly access: Access };

const validate = (deps: Deps, input: SendMessage): void => {
  const { MESSAGE_MAX_CHARS, FILES_PER_MESSAGE_MAX } = deps.env;
  if (input.text !== undefined && Array.from(input.text).length > MESSAGE_MAX_CHARS) {
    throw apiError('VALIDATION_FAILED', { fields: { text: 'the message is too long' } });
  }
  if ((input.attachmentIds?.length ?? 0) > FILES_PER_MESSAGE_MAX) {
    throw apiError('VALIDATION_FAILED', { fields: { attachmentIds: 'too many files' } });
  }
};

const enforceSlowMode = ({ chat, member }: Access, now: Date): void => {
  const waitMs = slowModeWaitMs({
    role: roleOf(member),
    slowModeSeconds: chat.slowModeSeconds,
    lastSentAt: member.lastSentAt,
    now,
  });
  if (waitMs > 0) throw apiError('SLOW_MODE', { retryAfterSeconds: Math.ceil(waitMs / 1000) });
};

/**
 * One transaction under the chat's row lock: the seq, the message, the change event
 * and the jobs commit together or not at all, so no seq is ever skipped.
 */
const store = async (
  deps: Deps,
  tx: Tx,
  request: Request,
  forwarded: Forwarded | null,
): Promise<Outcome> => {
  const { userId, chatId, input } = request;
  await lockChatRow(tx, chatId);
  const repeat = await findRepeat(tx, userId, input.clientMsgId, chatId, request.hash);
  if (repeat) return repeat;
  // Removals take the chat's lock first, so the membership needs none of its own.
  const access = await requireMember(tx, chatId, userId);
  await requireWrite(tx, access);
  const now = await deps.clock.now();
  enforceSlowMode(access, now);
  if (input.replyToSeq !== undefined) {
    await requireMessage(tx, access.member, input.replyToSeq);
  }
  const { id } = await insertMessage(tx, deps.env, now, { ...request, forwarded });
  return { id, access, fresh: true };
};

/**
 * Idempotent: the same client id returns the stored message and its seq, however many
 * times and on whichever copy it arrives, and costs nothing against the limit.
 */
export const sendMessage = async (
  deps: Deps,
  userId: bigint,
  chatId: number,
  input: SendMessage,
): Promise<Message> => {
  validate(deps, input);
  const hash = requestHash(chatId, input);
  const earlier = await findRepeat(deps.db, userId, input.clientMsgId, chatId, hash);
  if (earlier) return viewerMessage(deps.db, earlier.message, earlier.access.member);
  // Refuse strangers before they can create limiter state or copy files.
  await requireMember(deps.db, chatId, userId);
  const slot = await deps.limiter.take({
    key: `message:${userId}:${chatId}`,
    rule: limitRule(deps.env.LIMIT_MESSAGES_MAX, deps.env.LIMIT_MESSAGES_WINDOW_S),
    onFailure: 'open',
    // The body is part of the name: a different body under the same id is another
    // attempt, whose failure must not give back this one's slot.
    member: `${input.clientMsgId}:${hash.toString('base64url')}`,
  });
  let stored: Outcome;
  try {
    const forwarded = input.forwardFrom
      ? await readForwardSource(deps, userId, input.forwardFrom, chatId)
      : null;
    const request = { userId, chatId, input, hash };
    stored = await transaction(deps, (tx) => store(deps, tx, request, forwarded));
  } catch (error) {
    // Nothing is given back once a twin of this very request has been stored.
    let cause = error;
    const twin = await findRepeat(deps.db, userId, input.clientMsgId, chatId, hash).catch(
      (failure: unknown) => {
        // A conflict stored something else: this attempt stored nothing. Sends to two
        // chats take different locks, so only the constraint may have noticed.
        if (!isApiError(failure, 'IDEMPOTENCY_CONFLICT')) throw error;
        cause = failure;
        return null;
      },
    );
    if (!twin) await slot.refund();
    throw cause;
  }
  const { access } = stored;
  if (!stored.fresh) return viewerMessage(deps.db, stored.message, access.member);
  await slot.confirm();
  // Read after the commit: the chat's next sender need not wait for it.
  const message = await deps.db.message.findUniqueOrThrow({ where: { id: stored.id } });
  const shared = await broadcastMessage(deps.db, message);
  deps.publisher.toChat(chatId, Number(access.chat.membershipEpoch), [
    { type: 'message', message: shared },
  ]);
  // Only a quote reads differently for its sender than for the whole chat.
  return message.replyToSeq === null ? shared : viewerMessage(deps.db, message, access.member);
};
