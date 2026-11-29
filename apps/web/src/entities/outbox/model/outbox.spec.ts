import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openLocalDb } from '../../../shared/idb/database';
import { createOutbox } from './outbox';

describe('drafts', () => {
  it('survive a reload, per chat, until emptied', async () => {
    const db = await openLocalDb('drafts');
    await createOutbox(db).saveDraft(1, 'half a thought');
    const reloaded = createOutbox(db);
    expect([await reloaded.draft(1), await reloaded.draft(2)]).toEqual(['half a thought', '']);
    await reloaded.saveDraft(1, '');
    expect(await reloaded.draft(1)).toBe('');
  });
});
