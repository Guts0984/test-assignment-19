import { useMemo, useSyncExternalStore } from 'react';

const CHANGED = 'mf-location';

/**
 * The URL is the app's navigation state. Moving between screens changes it without
 * asking the server for anything, so navigation works offline.
 */
export const navigate = (to: string, options: { readonly replace?: boolean } = {}): void => {
  if (options.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event(CHANGED));
};

const subscribe = (listener: () => void) => {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('popstate', listener);
  };
};

const current = () => `${window.location.pathname}${window.location.search}`;

export interface Location {
  readonly path: string;
  readonly query: URLSearchParams;
}

export const useLocation = (): Location => {
  const href = useSyncExternalStore(subscribe, current, () => '/');
  return useMemo(() => {
    const url = new URL(href, 'http://local');
    return { path: url.pathname, query: url.searchParams };
  }, [href]);
};
