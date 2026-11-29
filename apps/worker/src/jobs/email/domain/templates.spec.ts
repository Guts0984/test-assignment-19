import { describe, expect, it } from 'vitest';
import { renderEmail } from './templates';

const to = 'a@x.test';
const url = 'http://localhost/confirm?token=abc';

describe('email templates', () => {
  it.each(['confirm', 'alreadyRegistered', 'passwordReset'] as const)(
    '%s carries its link',
    (template) => {
      const mail = renderEmail({ template, to, url });
      expect(mail.subject.length).toBeGreaterThan(5);
      expect(mail.text).toContain(url);
    },
  );

  it('describes a new device', () => {
    const mail = renderEmail({ template: 'newSignIn', to, userAgent: 'Firefox', ip: '1.2.3.4' });
    expect(mail.text).toContain('Firefox');
    expect(mail.text).toContain('1.2.3.4');
  });
});
