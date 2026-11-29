import type { SearchResult } from '@messenger/shared/schemas/api/messages';
import { describe, expect, it } from 'vitest';
import { directChat, people, send } from '../attacker/chats';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

const MESSAGES = [
  'write to dana.k@example.org today',
  'see https://example.org/docs/guide?page=2',
  'pi is 13.37 here',
  'rooms 8810-8815 are free',
  'the file is in /var/log/app.log',
  'call +38 (044) 123-45-67',
  'नमस्ते दुनिया',
  'caf\u00e9 opens at nine',
  'done👍nicely',
  'about 25 m² left',
  '時々、行く',
  '1\uFE0F\u20E3 keycap',
  'ΟΔΟΣ.ΑΘΗΝΑ',
  '東京都渋谷区に住む',
];

const CASES: readonly (readonly [string, number])[] = [
  ['dana.k@example.org', 0],
  ['https://example.org/docs/guide', 1],
  ['13.37', 2],
  ['8810-8815', 3],
  ['/var/log/app.log', 4],
  ['123-45-67', 5],
  ['नमस्ते', 6],
  ['cafe\u0301', 7],
  ['nicely', 8],
  ['渋谷', 13],
  ['谷区に', 13],
  ['m²', 9],
  ['時々', 10],
  ['1\uFE0F\u20E3 keycap', 11],
  ['ΟΔΟΣ', 12],
];

describe('search for text as it was written', () => {
  it('finds addresses, links, numbers, paths, marks and accents', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await directChat(a, b);
    for (const text of MESSAGES) await send(a, chatId, text);
    for (const [query, index] of CASES) {
      const reply = await b.api.get(`/api/search?q=${encodeURIComponent(query)}`);
      const { hits } = expectStatus<SearchResult>(reply, 200);
      expect(
        hits.map((hit) => hit.message.text),
        query,
      ).toContain(MESSAGES[index]);
    }
  });
});
