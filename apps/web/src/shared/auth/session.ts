import { meSchema, sessionSchema, type Me, type Session } from '@messenger/shared/schemas/api/auth';
import { apiFetch, isApiFailure } from '../api/fetcher';
import { createStore } from '../lib/store';

export type AuthState =
  | { readonly status: 'starting' }
  | { readonly status: 'signedOut' }
  /** `token` is null while offline: the cached data is shown until we reconnect. */
  | { readonly status: 'signedIn'; readonly me: Me; readonly token: string | null };

export const authStore = createStore<AuthState>({ status: 'starting' });

export const accessToken = (): string | null => {
  const state = authStore.get();
  return state.status === 'signedIn' ? state.token : null;
};

export const signedIn = (session: Session): void => {
  authStore.set({ status: 'signedIn', me: session.user, token: session.accessToken });
};

export interface SessionMemory {
  /** The account last signed in on this device, kept for offline starts. */
  readonly load: () => Promise<unknown>;
  readonly save: (me: Me | null) => Promise<void>;
}

/** Tabs share the refresh cookie, so they take turns rotating it. */
const exclusively = async <T>(task: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? await navigator.locks.request('mf-refresh', task) : task();

export const createSessionKeeper = (memory: SessionMemory) => {
  let running: Promise<boolean> | null = null;
  const rotate = async (): Promise<boolean> => {
    try {
      const reply = await exclusively(() =>
        apiFetch<unknown>('/api/auth/refresh', { method: 'POST' }),
      );
      const session = sessionSchema.parse(reply);
      signedIn(session);
      await memory.save(session.user);
      return true;
    } catch (error) {
      if (isApiFailure(error) && error.status < 500 && error.status !== 429) {
        authStore.set({ status: 'signedOut' });
        await memory.save(null);
        return false;
      }
      // Offline or the server is down: keep showing what this device has.
      const remembered = meSchema.safeParse(await memory.load());
      const current = authStore.get();
      if (current.status === 'starting') {
        authStore.set(
          remembered.success
            ? { status: 'signedIn', me: remembered.data, token: null }
            : { status: 'signedOut' },
        );
      }
      return false;
    }
  };
  return {
    /** Obtains a fresh access token; concurrent callers share one attempt. */
    refresh: (): Promise<boolean> => {
      running ??= rotate().finally(() => (running = null));
      return running;
    },
  };
};
