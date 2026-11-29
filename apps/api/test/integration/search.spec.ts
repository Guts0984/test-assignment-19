import type { SearchResult } from '@messenger/shared/schemas/api/messages';
import { describe, expect, it } from 'vitest';
import { createGroup, edit, people, remove, send } from '../attacker/chats';
import { fillActivity } from '../attacker/activity';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();
const find = async (device: Device, query: string) =>
  expectStatus<SearchResult>(await device.api.get(`/api/search?${query}`), 200);
const texts = async (device: Device, q: string) =>
  (await find(device, `q=${encodeURIComponent(q)}`)).hits.map((h) => h.message.text);

describe('search', () => {
  it('matches all words with a prefix on the last, newest first, in any script', async () => {
    const [me, other] = (await people(stack(), 2)) as [Device, Device];
    const first = await createGroup(me, [other], { title: 'first' });
    const second = await createGroup(other, [me], { title: 'second' });
    await send(other, first, 'Release plan for Friday');
    await send(other, second, 'The release PLANNING meeting');
    await send(me, first, 'unrelated');
    await send(me, first, 'привіт світ');
    expect(await texts(me, 'release plan')).toEqual([
      'The release PLANNING meeting',
      'Release plan for Friday',
    ]);
    expect(await texts(me, 'plan release')).toEqual(['Release plan for Friday']);
    expect(await texts(me, 'ПРИВ')).toEqual(['привіт світ']);
    expect((await find(me, `q=release&chatId=${first}`)).hits.map((h) => h.chatTitle)).toEqual([
      'first',
    ]);
    await edit(other, first, 1, 'postponed');
    await remove(me, second, 1, 'me');
    expect(await texts(me, 'release')).toEqual([]);
    expect(await texts(other, 'release')).toEqual(['The release PLANNING meeting']);
  });

  it.each([`'; DROP TABLE messages;--`, 'a & b | !c :* ( ) <-> \\', '😀 !!!', '%_%'])(
    'treats %j as plain words',
    async (q) => {
      const [me] = (await people(stack(), 1)) as [Device];
      const reply = await me.api.get(`/api/search?q=${encodeURIComponent(q)}`);
      expect([200, 400]).toContain(reply.status);
      if (reply.status === 400) expectError(reply, 400, 'VALIDATION_FAILED');
      expect(await stack().db.message.count()).toBeGreaterThan(0);
    },
  );

  it('pages through old matches beyond the recent window exactly once', async () => {
    const [me, other] = (await people(stack(), 2)) as [Device, Device];
    const busy = await createGroup(other, [me]);
    const quiet = await createGroup(other, [me]);
    await send(other, quiet, 'needle in the quiet chat');
    await send(other, busy, 'needle before the flood');
    await fillActivity(stack(), { chatId: busy, authorId: other.user.id, changes: 5000 });
    for (let n = 0; n < 25; n += 1) {
      if (n % 19 === 0) await stack().clock.advance(11_000);
      await send(other, busy, `needle ${n}`);
    }
    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: SearchResult = await find(me, `q=needle${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.hits.map((h) => String(h.message.text)));
      cursor = page.nextCursor;
    }
    const expected = [
      ...Array.from({ length: 25 }, (_, n) => `needle ${24 - n}`),
      'needle before the flood',
      'needle in the quiet chat',
    ];
    expect(seen).toEqual(expected);
  });
});
