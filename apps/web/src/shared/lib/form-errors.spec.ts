import { describe, expect, it } from 'vitest';
import { errorText, formErrors } from './form-errors';

const failure = (code: string, extra: object = {}) => ({
  status: 400,
  error: { code, message: `message for ${code}`, ...extra },
});

describe('form errors', () => {
  it('puts field messages next to their fields', () => {
    const error = failure('VALIDATION_FAILED', { fields: { email: 'bad', other: 'x' } });
    expect(formErrors(error, ['email'])).toEqual({ fields: { email: 'bad' }, form: null });
  });

  it('knows which field a code is about', () => {
    expect(formErrors(failure('USERNAME_TAKEN'), ['username']).fields).toHaveProperty('username');
    expect(formErrors(failure('INVALID_CREDENTIALS'), ['email', 'password']).fields).toHaveProperty(
      'password',
    );
  });

  it('shows anything else on the form, with the wait', () => {
    const limited = failure('RATE_LIMITED', { retryAfterSeconds: 7 });
    expect(formErrors(limited, ['email']).form).toBe('message for RATE_LIMITED (wait 7 s)');
    expect(errorText(new TypeError('fetch failed'))).toContain('No connection');
  });
});
