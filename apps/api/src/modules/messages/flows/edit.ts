import { recordChanges } from '@messenger/db/changes';
import { Prisma } from '@messenger/db/client';
import { enqueueJob } from '@messenger/db/outbox';
import { firstUrl } from '@messenger/shared/messages/text';
import { canEdit, type ServerMessageState } from '@messenger/shared/permissions/message';
import type { Message } from '@messenger/shared/schemas/entities';
import { apiError, unwrap } from '../../../common/api-error';
import {
  requireMember,
  requireMessage,
  requireWrite,
  type Message as Row,
} from '../../core/access';
import { transaction, type Deps, type Tx } from '../../core/deps';
import { broadcastMessage, viewerMessage } from '../../entities/messages';
import { mentionedMembers } from './mentions';

export interface Edit {
  readonly chatId: number;
  readonly seq: number;
  readonly text: string;
  /** The version the author was looking at. */
  readonly version: number;
}

/** The update applies only to the quoted version of a message that still exists. */
const applyEdit = async (tx: Tx, row: Row, edit: Edit, now: Date): Promise<boolean> => {
  const keepsLink = firstUrl(row.text ?? '') === firstUrl(edit.text);
  const changed = await tx.message.updateMany({
    where: { id: row.id, version: edit.version, state: { not: 'deleted' } },
    data: {
      text: edit.text,
      state: 'edited',
      version: { increment: 1 },
      rev: { increment: 1 },
      editedAt: now,
      ...(keepsLink ? {} : { linkPreview: Prisma.DbNull }),
    },
  });
  return changed.count === 1;
};

const refusal = async (tx: Tx, row: Row, edit: Edit): Promise<Row> => {
  const current = await tx.message.findUniqueOrThrow({ where: { id: row.id } });
  if (current.state === 'deleted') throw apiError('MESSAGE_DELETED');
  // A retried edit whose response was lost has already been applied.
  if (current.version === edit.version + 1 && current.text === edit.text) return current;
  throw apiError('VERSION_CONFLICT');
};

const afterEdit = async (deps: Deps, tx: Tx, updated: Row, edit: Edit, now: Date) => {
  await tx.mention.deleteMany({ where: { messageId: updated.id } });
  const limit = deps.env.MENTIONS_MAX;
  const mentions = await mentionedMembers(tx, updated.chatId, edit.text, limit);
  if (mentions.length > 0) {
    await tx.mention.createMany({
      data: mentions.map((id) => ({ messageId: updated.id, userId: id })),
    });
  }
  await recordChanges(tx, now, { kind: 'message', chatId: updated.chatId, ref: updated.seq });
  if (firstUrl(edit.text) && updated.linkPreview === null) {
    const job = { chatId: edit.chatId, seq: edit.seq, version: updated.version };
    await enqueueJob(tx, 'linkPreview', job, now);
  }
};

export const editMessage = async (deps: Deps, userId: bigint, edit: Edit): Promise<Message> => {
  if (Array.from(edit.text).length > deps.env.MESSAGE_MAX_CHARS) {
    throw apiError('VALIDATION_FAILED', { fields: { text: 'the message is too long' } });
  }
  const result = await transaction(deps, async (tx) => {
    const access = await requireMember(tx, edit.chatId, userId, 'share');
    await requireWrite(tx, access);
    const row = await requireMessage(tx, access.member, edit.seq);
    unwrap(
      canEdit({
        isAuthor: row.senderId === userId,
        state: row.state as ServerMessageState,
        isForwarded: row.forwardedFromUserId !== null,
      }),
    );
    const now = await deps.clock.now();
    if (!(await applyEdit(tx, row, edit, now))) {
      return { access, row: await refusal(tx, row, edit), changed: false };
    }
    const updated = await tx.message.findUniqueOrThrow({ where: { id: row.id } });
    await afterEdit(deps, tx, updated, edit, now);
    return { access, row: updated, changed: true };
  });
  if (result.changed) {
    deps.publisher.toChat(edit.chatId, Number(result.access.chat.membershipEpoch), [
      { type: 'message', message: await broadcastMessage(deps.db, result.row) },
    ]);
  }
  return viewerMessage(deps.db, result.row, result.access.member);
};
