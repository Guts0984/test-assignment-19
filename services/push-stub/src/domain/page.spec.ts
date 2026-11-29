import { describe, expect, it } from 'vitest';
import { renderPage } from './page';

const push = { receivedAt: '2026-01-01T00:00:00Z', token: 'pt1.dev1.sig', chatId: 7, count: 1 };

describe('device page', () => {
  it('shows time, chat number and text per device, without the token', () => {
    const html = renderPage([{ ...push, text: 'hello' }]);
    expect(html).toContain('Device dev1');
    expect(html).toContain('<td>7</td>');
    expect(html).toContain('hello');
    expect(html).not.toContain('pt1.dev1.sig');
  });

  it('escapes hostile text', () => {
    const html = renderPage([{ ...push, text: '<script>alert("x")</script>' }]);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&#60;script&#62;');
  });
});
