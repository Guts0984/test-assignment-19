import type { ReportList } from '@messenger/shared/schemas/api/files';
import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, remove, send } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();
const open = async (moderator: Device) =>
  expectStatus<ReportList>(await moderator.api.get('/api/moderation/reports'), 200).reports;

describe('reports', () => {
  it('reach the moderator once, show only the reported message, and keep no copy', async () => {
    const [moderator, author, reporter, outsider] = (await people(stack(), 4)) as [
      Device,
      Device,
      Device,
      Device,
    ];
    await stack().db.user.update({ where: { id: moderator.user.id }, data: { isModerator: true } });
    const chatId = await createGroup(author, [reporter]);
    const bad = await send(author, chatId, 'offensive words');
    await send(author, chatId, 'private words');
    const body = { chatId, seq: bad.seq, reason: 'abuse' };
    await burst(6, () => reporter.api.post('/api/reports', body));
    expectError(await outsider.api.post('/api/reports', body), 404, 'CHAT_NOT_FOUND');
    expectError(await author.api.post('/api/reports', body), 400, 'VALIDATION_FAILED');
    expectStatus(
      await reporter.api.post('/api/reports', { userId: author.user.id, reason: 'x' }),
      204,
    );
    const reports = await open(moderator);
    expect(reports).toHaveLength(2);
    expect(reports.find((r) => r.message)?.message?.text).toBe('offensive words');
    expect(JSON.stringify(reports)).not.toContain('private words');
    // The moderator is not a member: the chat itself stays closed.
    expectError(await moderator.api.get(`/api/chats/${chatId}/messages`), 404);
    expectStatus(await remove(author, chatId, bad.seq), 204);
    expect(JSON.stringify(await open(moderator))).not.toContain('offensive words');
    const first = reports[0]?.id;
    expectStatus(await moderator.api.post(`/api/moderation/reports/${first}/resolve`), 204);
    expectStatus(await moderator.api.post(`/api/moderation/reports/${first}/resolve`), 204);
    expect(await open(moderator)).toHaveLength(1);
    expectError(await reporter.api.get('/api/moderation/reports'), 403, 'FORBIDDEN');
  });
});
