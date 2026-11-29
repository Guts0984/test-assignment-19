import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { directChat, people, PNG, send, sendRaw, uploadId } from '../attacker/chats';
import { poll } from '../attacker/poll';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({ workers: 1 });

describe('copies made for forwarding', () => {
  it('are not made for a refused sender, and unused ones are removed', async () => {
    const [a, b, c] = (await people(stack(), 3)) as [Device, Device, Device];
    const source = await directChat(a, c);
    const target = await directChat(a, b);
    const fileId = await uploadId(a, PNG);
    const original = await send(a, source, { attachmentIds: [fileId] });
    const forwardFrom = { chatId: source, seq: original.seq };
    expectStatus(await b.api.put(`/api/blocks/${a.user.id}`), 204);
    const cleanups = () => stack().db.outboxJob.count({ where: { type: 'fileDelete' } });
    const before = await cleanups();
    for (let n = 0; n < 5; n += 1) {
      expect((await sendRaw(a, target, { forwardFrom })).status).toBe(403);
    }
    expect(await cleanups()).toBe(before);

    // A repeated forward copies once more at most; the spare copy is queued for removal.
    expectStatus(await b.api.del(`/api/blocks/${a.user.id}`), 204);
    const clientMsgId = randomUUID();
    await Promise.all(
      Array.from({ length: 4 }, () => sendRaw(a, target, { clientMsgId, forwardFrom })),
    );
    expect(await stack().db.storedFile.count({ where: { ownerId: a.user.id } })).toBe(2);
    await stack().clock.advance(3_700_000);
    await poll(
      async () =>
        (await stack().db.outboxJob.count({ where: { type: 'fileDelete', status: 'pending' } })) ===
        0,
      'the cleanups',
      30_000,
    );
    await stack().clock.reset();
    // The forwarded message still opens its own copy.
    const history = await b.api.get(`/api/chats/${target}/messages`);
    expect(history.status).toBe(200);
  });
});
