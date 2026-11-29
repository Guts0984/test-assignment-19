import type { createReportSchema, ReportList } from '@messenger/shared/schemas/api/files';
import type { z } from 'zod';
import { apiError } from '../../../common/api-error';
import { requireMember, requireMessage } from '../../core/access';
import type { Deps } from '../../core/deps';

/** A report points at a user, or at a message the reporter can see. No text is copied. */
export const createReport = async (
  deps: Deps,
  reporterId: bigint,
  input: z.infer<typeof createReportSchema>,
): Promise<void> => {
  const { chatId, seq, reason } = input;
  let target = input.userId === undefined ? null : BigInt(input.userId);
  if (chatId !== undefined && seq !== undefined) {
    const { member } = await requireMember(deps.db, chatId, reporterId);
    target = (await requireMessage(deps.db, member, seq)).senderId;
  }
  if (target === null || !(await deps.db.user.findUnique({ where: { id: target } }))) {
    throw apiError('NOT_FOUND');
  }
  if (target === reporterId) {
    throw apiError('VALIDATION_FAILED', { fields: { userId: 'you cannot report yourself' } });
  }
  const now = await deps.clock.now();
  // One open report per reporter and subject: repeats are ignored.
  await deps.db.$executeRaw`
    INSERT INTO reports (reporter_id, target_user_id, chat_id, message_seq, reason, created_at)
    VALUES (${reporterId}, ${target}, ${chatId ?? null}, ${seq ?? null}, ${reason}, ${now})
    ON CONFLICT DO NOTHING`;
};

export const listReports = async (
  { db }: Deps,
  status: 'open' | 'resolved',
): Promise<ReportList> => {
  const reports = await db.report.findMany({
    where: { status },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const people = await db.user.findMany({
    where: { id: { in: reports.flatMap((r) => [r.reporterId, r.targetUserId]) } },
  });
  const person = (id: bigint) => {
    const user = people.find((u) => u.id === id);
    return { id: Number(id), username: user?.username ?? '', banned: Boolean(user?.bannedAt) };
  };
  const reported = async (chatId: bigint | null, seq: bigint | null) => {
    if (chatId === null || seq === null) return null;
    const message = await db.message.findUnique({ where: { chatId_seq: { chatId, seq } } });
    if (!message) return null;
    const links = await db.attachment.findMany({ where: { messageId: message.id } });
    const files = await db.storedFile.findMany({
      where: { id: { in: links.map((link) => link.fileId) } },
    });
    return {
      chatId: Number(chatId),
      seq: Number(seq),
      state: message.state as 'active' | 'edited' | 'deleted',
      text: message.text,
      attachments: files.map((file) => file.name),
    };
  };
  return {
    reports: await Promise.all(
      reports.map(async (report) => ({
        id: Number(report.id),
        reason: report.reason,
        status: report.status as 'open' | 'resolved',
        createdAt: report.createdAt.toISOString(),
        reporter: person(report.reporterId),
        target: person(report.targetUserId),
        message: await reported(report.chatId, report.messageSeq),
      })),
    ),
  };
};

export const resolveReport = async (
  deps: Deps,
  moderatorId: bigint,
  reportId: number,
): Promise<void> => {
  if (!(await deps.db.report.findUnique({ where: { id: reportId } }))) {
    throw apiError('NOT_FOUND');
  }
  await deps.db.report.updateMany({
    where: { id: reportId, status: 'open' },
    data: { status: 'resolved', resolvedBy: moderatorId, resolvedAt: await deps.clock.now() },
  });
};
