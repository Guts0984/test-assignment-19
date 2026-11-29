import { describe, expect, it } from 'vitest';
import { createGroup, people, react, remove, send } from '../attacker/chats';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

/** The checker itself: each corruption must be noticed. */
describe('assertInvariants', () => {
  it('passes on healthy data and fails on every kind of damage', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(a, [b]);
    for (let n = 0; n < 4; n += 1) await send(a, chatId, `m${n}`);
    await react(b, chatId, 1, '👍');
    await remove(a, chatId, 4);
    await assertInvariants(stack());
    const damage: [string, string, string][] = [
      ['seqs', `UPDATE chats SET last_seq = 9`, `UPDATE chats SET last_seq = 4`],
      ['marker', `UPDATE memberships SET read_up_to = 99`, `UPDATE memberships SET read_up_to = 0`],
      ['count', `UPDATE chats SET member_count = 7`, `UPDATE chats SET member_count = 2`],
      [
        'reactions',
        `UPDATE messages SET reaction_counts = '{"👍":5}' WHERE seq = 1`,
        `UPDATE messages SET reaction_counts = '{"👍":1}' WHERE seq = 1`,
      ],
      [
        'tombstone',
        `INSERT INTO pins SELECT ${chatId}, 4, ${a.user.id}, now()`,
        `DELETE FROM pins`,
      ],
      [
        'feed',
        `UPDATE change_events SET ref = 77 WHERE kind = 'message' AND ref = 2`,
        `UPDATE change_events SET ref = 2 WHERE kind = 'message' AND ref = 77`,
      ],
    ];
    for (const [name, corrupt, repair] of damage) {
      await stack().db.$executeRawUnsafe(corrupt);
      await expect(assertInvariants(stack(), { replay: false }), name).rejects.toThrow();
      await stack().db.$executeRawUnsafe(repair);
    }
    await assertInvariants(stack());
    // A message changed behind the feed's back is caught only by the replay.
    await stack().db.$executeRaw`UPDATE messages SET text = 'silently changed' WHERE seq = 2`;
    await stack().db.$executeRaw`DELETE FROM change_events WHERE kind = 'message' AND ref = 3`;
    await expect(assertInvariants(stack())).rejects.toThrow();
  });
});
