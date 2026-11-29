import { describe, expect, it } from 'vitest';
import {
  createGroup,
  edit,
  history,
  people,
  react,
  read,
  remove,
  removeMember,
  send,
} from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';
import { fillActivity } from '../attacker/activity';

// The test moves the clock an hour: sessions must outlive that.
const stack = useStack({ env: { ACCESS_TOKEN_TTL_SECONDS: '86400' } });

describe('INV-4: an offline device catches up completely', () => {
  it('equals an always-online device after an hour and 5000 changes', async () => {
    const [user, owner, other, third] = (await people(stack(), 4)) as [
      Device,
      Device,
      Device,
      Device,
    ];
    const laptop = await signIn(stack(), user.user, { copy: 1 });
    const stays = await createGroup(owner, [user, other, third], { historyVisible: true });
    const leaves = await createGroup(other, [user, owner]);
    const busy = await createGroup(third, [user, owner]);
    for (const chatId of [stays, leaves, busy]) await send(owner, chatId, 'before');
    const [online, offline] = [createHeadless(user), createHeadless(laptop)];
    await online.bootstrap();
    await offline.bootstrap();
    const spares = await Promise.all(
      [0, 1].map(async (copy) => createHeadless(await signIn(stack(), user.user, { copy }))),
    );
    for (const spare of spares) await spare.bootstrap();
    await stack().clock.advance(3_600_000);

    // Real requests of every kind, with the online device following along.
    for (let n = 0; n < 6; n += 1) {
      await stack().clock.advance(11_000);
      const message = await send(owner, stays, `live ${n}`);
      await send(other, leaves, `leaving soon ${n}`);
      await edit(owner, stays, message.seq, `edited ${n}`);
      await react(user, stays, message.seq, '👍');
      if (n % 2 === 0) await remove(owner, stays, message.seq);
      const second = await send(other, stays, `second ${n}`);
      if (n % 3 === 0) await remove(user, stays, second.seq, 'me');
      await read(laptop, busy, n);
      await online.sync();
    }
    expectStatus(await owner.api.put(`/api/chats/${stays}/pins/1`), 204);
    expectStatus(
      await third.api.patch(`/api/chats/${busy}`, { title: 'renamed', slowModeSeconds: 5 }),
      200,
    );
    expectStatus(await user.api.put(`/api/chats/${stays}/mute`, { duration: 'forever' }), 204);
    expectStatus(await user.api.put(`/api/blocks/${third.user.id}`), 204);
    expectStatus(await removeMember(other, leaves, user), 204);
    expectStatus(await removeMember(third, busy, owner), 204);
    // Bulk traffic up to 5000 changes in total.
    await fillActivity(stack(), { chatId: stays, authorId: owner.user.id, changes: 5000 });
    await online.sync();

    const during = send(other, stays, 'sent while syncing');
    // Three devices that were away equally long: one slow moment of a shared machine
    // must not decide, so the middle one counts.
    const times: number[] = [];
    const timed = async (device: typeof offline) => {
      const started = performance.now();
      const result = await device.sync();
      times.push(performance.now() - started);
      return result;
    };
    const outcome = await timed(offline);
    for (const spare of spares) await timed(spare);
    const elapsed = times.sort((x, y) => x - y)[1] ?? Infinity;
    await during;
    await online.sync();
    await offline.sync();

    expect(outcome.resets).toBe(0);
    expect(outcome.pages).toBeGreaterThanOrEqual(5);
    expect(elapsed).toBeLessThan(1000);
    expect(offline.snapshot()).toEqual(online.snapshot());
    expect(offline.totalUnread()).toBe(online.totalUnread());
    expect(offline.state().blocks).toEqual(online.state().blocks);
    expect(
      offline
        .snapshot()
        .map((c) => c.chatId)
        .sort(),
    ).toEqual([stays, busy].sort());
    // And both equal what the server serves.
    const served = await history(user, stays, '?limit=100');
    const held = offline.snapshot().find((c) => c.chatId === stays)?.messages ?? [];
    const byId = new Map(held.map((m) => [m.seq, [m.text, m.state, m.reactions]]));
    for (const message of served) {
      expect(byId.get(message.seq)).toEqual([message.text, message.state, message.reactions]);
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('loses nothing when pages are dropped, repeated, restarted or Redis is flushed', async () => {
    const [user, owner] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, [user]);
    const reference = createHeadless(user);
    await reference.bootstrap();
    const tablet = await signIn(stack(), user.user, { copy: 1 });
    let calls = 0;
    const flaky = createHeadless(tablet, async (path) => {
      calls += 1;
      if (calls % 5 === 2) throw new Error('connection dropped');
      if (calls % 5 === 4) {
        await tablet.api.get(path);
        throw new Error('response lost');
      }
      return tablet.api.get(path);
    });
    await expect
      .poll(() =>
        flaky.bootstrap().then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    await fillActivity(stack(), { chatId, authorId: owner.user.id, changes: 4000 });
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (attempt === 2) await stack().flushRedis();
      if (attempt === 3) {
        await stack().copies[1]?.kill();
        await stack().copies[1]?.start();
      }
      const done = await flaky.sync().then(
        () => true,
        () => false,
      );
      if (done && attempt > 3) break;
    }
    await flaky.sync().catch(() => flaky.sync());
    await reference.sync();
    expect(flaky.snapshot()).toEqual(reference.snapshot());
    expect(flaky.snapshot()[0]?.messages.length).toBeGreaterThan(1000);
  });
});
