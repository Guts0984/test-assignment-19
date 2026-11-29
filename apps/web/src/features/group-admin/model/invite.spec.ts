import { describe, expect, it } from 'vitest';
import { inviteExpiry, inviteFormSchema } from './invite';

describe('invite form', () => {
  it.each([
    [{ maxUses: '0', hours: '1' }, 'maxUses'],
    [{ maxUses: '1.5', hours: '1' }, 'maxUses'],
    [{ maxUses: 'x', hours: '1' }, 'maxUses'],
    [{ maxUses: '5', hours: '-1' }, 'hours'],
    [{ maxUses: '5', hours: '100000' }, 'hours'],
  ])('names the wrong field for %o', (input, field) => {
    const result = inviteFormSchema.safeParse(input);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });

  it('turns hours into an instant', () => {
    expect(inviteFormSchema.parse({ maxUses: '3', hours: '2' })).toEqual({ maxUses: 3, hours: 2 });
    expect(inviteExpiry(2, 0)).toBe('1970-01-01T02:00:00.000Z');
  });
});
