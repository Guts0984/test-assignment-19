import { describe, expect, it } from 'vitest';
import { directChat, edit, people, send } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import type { Device } from '../attacker/users';

const stack = useStack({ copies: 1 });

describe('values past what the database holds', () => {
  it('are refused with a code, never a server error', async () => {
    const [a, b] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await directChat(a, b);
    const { seq } = await send(a, chatId, 'text');
    for (const version of [2_147_483_648, Number.MAX_SAFE_INTEGER]) {
      expectError(await edit(a, chatId, seq, 'other', version), 400, 'VALIDATION_FAILED');
    }
    for (const cursor of ['999999999999999_1', '253402300800000_1']) {
      const reply = await a.api.get(`/api/search?q=text&cursor=${cursor}`);
      expectError(reply, 400, 'VALIDATION_FAILED');
    }
    const long = encodeURIComponent(`a${'𝔸'.repeat(80)}`);
    expect((await a.api.get(`/api/search?q=${long}`)).status).toBe(200);
  });
});
