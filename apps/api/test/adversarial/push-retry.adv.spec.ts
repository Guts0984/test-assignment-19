import { describe, it } from 'vitest';
import { createGroup, people, send } from '../attacker/chats';
import { poll } from '../attacker/poll';
import { assertPushInvariants, withPush } from '../attacker/pushes';
import { useStack } from '../attacker/use-stack';
import { expectStatus, newDevice, type Device } from '../attacker/users';

const stack = useStack({ workers: 2, env: { PUSH_MAX_ATTEMPTS: '1', PRESENCE_GRACE_MS: '300' } });

describe('a failed push run again by hand', () => {
  it('waits for a newer one on its way, and for the window after it', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const moderator = await newDevice(stack(), { isModerator: true });
    const chatId = await createGroup(a, [b]);
    const token = await withPush(stack(), b);
    await stack().push.failNext(1, 'error');
    await send(a, chatId, 'first');
    const status = async (want: string) =>
      (await stack().db.pushBatch.count({ where: { chatId, status: want } })) === 1;
    await poll(() => status('failed'), 'the first to fail', 30_000);
    await stack().push.setLatency(1_500);
    await send(a, chatId, 'second');
    await poll(() => status('sending'), 'the second to leave', 30_000);
    const job = await stack().db.outboxJob.findFirstOrThrow({
      where: { type: 'pushSend', status: 'failed' },
    });
    expectStatus(await moderator.api.post(`/api/moderation/jobs/${job.id}/retry`), 204);
    await poll(async () => (await stack().push.received(token)).length === 2, 'both', 40_000);
    await stack().push.setLatency(0);
    await poll(
      async () => (await stack().db.pushBatch.count({ where: { chatId, status: 'sent' } })) === 2,
      'both recorded',
    );
    await assertPushInvariants(stack());
  });
});
