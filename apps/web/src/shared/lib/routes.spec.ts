import { describe, expect, it } from 'vitest';
import { chatPath, matchRoute, numberParam, returnPath, searchPath } from './routes';

describe('routes', () => {
  it.each([
    ['/', { name: 'home' }],
    ['/chats/12', { name: 'chat', chatId: 12 }],
    ['/chats/12/info', { name: 'chatInfo', chatId: 12 }],
    ['/invite/a-B_9', { name: 'invite', token: 'a-B_9' }],
    ['/chats/0', { name: 'notFound' }],
    ['/chats/abc', { name: 'notFound' }],
    ['/chats/1/x', { name: 'notFound' }],
    ['/invite/<x>', { name: 'notFound' }],
    ['/nothing', { name: 'notFound' }],
  ])('%s', (path, route) => {
    expect(matchRoute(path)).toEqual(route);
  });

  it('round-trips the state kept in the URL', () => {
    const url = new URL(chatPath(5, 40), 'http://x');
    expect(matchRoute(url.pathname)).toEqual({ name: 'chat', chatId: 5 });
    expect(numberParam(url.searchParams, 'msg')).toBe(40);
    const search = new URL(searchPath('a & b=c', 7), 'http://x');
    expect(search.searchParams.get('q')).toBe('a & b=c');
    expect(numberParam(search.searchParams, 'chat')).toBe(7);
    expect(numberParam(new URLSearchParams('msg=-1'), 'msg')).toBeUndefined();
  });

  it.each(['https://evil.example', '//evil.example', 'javascript:alert(1)', '/\\evil'])(
    'never redirects to %s',
    (next) => {
      expect(returnPath(new URLSearchParams({ next }))).toBe('/');
    },
  );

  it('returns within the app', () => {
    expect(returnPath(new URLSearchParams({ next: '/invite/abc' }))).toBe('/invite/abc');
  });
});
