export type Route =
  | { readonly name: 'home' }
  | { readonly name: 'login' | 'register' | 'confirm' | 'reset' }
  | { readonly name: 'search' | 'new' | 'settings' | 'moderator' }
  | { readonly name: 'chat' | 'chatInfo'; readonly chatId: number }
  | { readonly name: 'invite'; readonly token: string }
  | { readonly name: 'notFound' };

const PLAIN: Readonly<Record<string, Route>> = {
  '/': { name: 'home' },
  '/login': { name: 'login' },
  '/register': { name: 'register' },
  '/confirm': { name: 'confirm' },
  '/reset-password': { name: 'reset' },
  '/search': { name: 'search' },
  '/new': { name: 'new' },
  '/settings': { name: 'settings' },
  '/moderator': { name: 'moderator' },
};

export const matchRoute = (path: string): Route => {
  const plain = PLAIN[path];
  if (plain) return plain;
  const chat = /^\/chats\/([1-9]\d{0,14})(\/info)?$/.exec(path);
  if (chat) return { name: chat[2] ? 'chatInfo' : 'chat', chatId: Number(chat[1]) };
  const invite = /^\/invite\/([\w-]{1,100})$/.exec(path);
  return invite?.[1] ? { name: 'invite', token: invite[1] } : { name: 'notFound' };
};

export const chatPath = (chatId: number, seq?: number): string =>
  `/chats/${chatId}${seq === undefined ? '' : `?msg=${seq}`}`;

export const searchPath = (query: string, chatId?: number): string => {
  const params = new URLSearchParams({ q: query });
  if (chatId !== undefined) params.set('chat', String(chatId));
  return `/search?${params.toString()}`;
};

/** A positive whole number from the query string, or undefined. */
export const numberParam = (query: URLSearchParams, name: string): number | undefined => {
  const value = query.get(name);
  return value && /^[1-9]\d{0,14}$/.test(value) ? Number(value) : undefined;
};

/** Where to go after signing in: only paths within the app. */
export const returnPath = (query: URLSearchParams): string => {
  const next = query.get('next');
  return next && /^\/(?!\/)[\w\-./?=&%]*$/.test(next) ? next : '/';
};
