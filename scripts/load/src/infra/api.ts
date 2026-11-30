import { setTimeout as sleep } from 'node:timers/promises';
import { sessionSchema } from '@messenger/shared/schemas/api/auth';

export interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterMs: number;
}

export interface Api {
  readonly login: (email: string, password: string) => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly token: () => string;
  /** The server ended the session: nothing will succeed any more. */
  readonly ended: () => boolean;
  /** Rejects when the network fails or the signal cuts the request. */
  readonly call: (
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ) => Promise<Reply>;
}

const TIMEOUT_MS = 30_000;
const LOGIN_ATTEMPTS = 20;

/** One device's HTTP session: access token, refresh cookie and one retry after 401. */
export const createApi = (base: string): Api => {
  let token = '';
  let cookie = '';
  let refreshing: Promise<void> | null = null;
  let ended = false;
  const send = async (method: string, path: string, body?: unknown, signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const set = response.headers.getSetCookie()[0]?.split(';')[0];
    if (set) cookie = set;
    const text = await response.text();
    const json: unknown = response.headers.get('content-type')?.includes('json')
      ? JSON.parse(text)
      : null;
    const retryAfterMs = Number(response.headers.get('retry-after') ?? 0) * 1000;
    return { status: response.status, body: json, retryAfterMs };
  };
  const signedIn = (reply: Reply, what: string) => {
    if (reply.status !== 200) throw new Error(`${what} answered ${reply.status}`);
    token = sessionSchema.parse(reply.body).accessToken;
  };
  const refresh = () =>
    (refreshing ??= (
      ended ? Promise.reject(new Error('signed out')) : send('POST', '/api/auth/refresh')
    )
      .then((reply) => {
        // As the web client does: a refusal is final, everything else is tried again.
        if (reply.status === 401) ended = true;
        signedIn(reply, 'refresh');
      })
      .finally(() => (refreshing = null)));
  return {
    // An overloaded or limited server says when to come back, and a client does.
    login: async (email, password) => {
      for (let attempt = 1; ; attempt += 1) {
        const reply = await send('POST', '/api/auth/login', { email, password });
        const passing = reply.status === 429 || reply.status >= 500;
        if (!passing || attempt >= LOGIN_ATTEMPTS) {
          signedIn(reply, 'login');
          return;
        }
        await sleep(Math.max(reply.retryAfterMs, attempt * 500));
      }
    },
    refresh,
    ended: () => ended,
    token: () => token,
    call: async (method, path, body, signal) => {
      const first = await send(method, path, body, signal);
      if (first.status !== 401) return first;
      await refresh();
      return send(method, path, body, signal);
    },
  };
};
