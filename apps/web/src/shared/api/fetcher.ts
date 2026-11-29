import { errorSchema, type ErrorBody } from '@messenger/shared/schemas/error';

export interface ApiFailure {
  readonly status: number;
  readonly error: ErrorBody['error'];
}

export const isApiFailure = (value: unknown): value is ApiFailure =>
  typeof value === 'object' && value !== null && 'status' in value && 'error' in value;

export interface Transport {
  readonly baseUrl: string;
  readonly accessToken: () => string | null;
  /** Obtains a new access token; false when the session is over. */
  readonly refresh: () => Promise<boolean>;
}

const transport: { current: Transport } = {
  current: { baseUrl: '', accessToken: () => null, refresh: () => Promise.resolve(false) },
};

/** Called once by the app shell. */
export const configureTransport = (next: Transport): void => {
  transport.current = next;
};

const failure = (status: number, body: unknown): ApiFailure => {
  const parsed = errorSchema.safeParse(body);
  const error = parsed.success
    ? parsed.data.error
    : { code: 'INTERNAL' as const, message: 'The server answered unexpectedly' };
  return { status, error };
};

const parseBody = (text: string): unknown => {
  try {
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
};

/** A request that is never answered must end, or whatever waits for it waits for ever. */
const REQUEST_TIMEOUT_MS = 30_000;
/** A 20 MB file on a slow link. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

const deadline = (init: RequestInit): AbortSignal => {
  const upload = init.body instanceof Blob;
  const limit = AbortSignal.timeout(upload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  return init.signal ? AbortSignal.any([init.signal, limit]) : limit;
};

const send = (url: string, init: RequestInit): Promise<Response> => {
  const { baseUrl, accessToken } = transport.current;
  const headers = new Headers(init.headers);
  const token = accessToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  return fetch(`${baseUrl}${url}`, {
    ...init,
    headers,
    credentials: 'include',
    signal: deadline(init),
  });
};

/**
 * The mutator behind every generated request. An expired access token is refreshed
 * once. Rejects with an `ApiFailure`; a network failure rejects with the fetch error.
 */
export const apiFetch = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  let response = await send(url, init);
  if (response.status === 401 && !url.startsWith('/api/auth/')) {
    if (await transport.current.refresh()) response = await send(url, init);
  }
  const body = parseBody(await response.text());
  if (!response.ok) {
    const failed = failure(response.status, body);
    // A banned account is refused with 403, not 401: the refresh then ends the session.
    if (failed.error.code === 'ACCOUNT_BANNED' && !url.startsWith('/api/auth/')) {
      await transport.current.refresh();
    }
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a typed failure value
    throw failed;
  }
  return body as T;
};
