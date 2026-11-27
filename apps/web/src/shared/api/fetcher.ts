import { errorSchema, type ErrorBody } from '@messenger/shared/schemas/error';

export interface ApiFailure {
  readonly status: number;
  readonly error: ErrorBody['error'];
}

export const isApiFailure = (value: unknown): value is ApiFailure =>
  typeof value === 'object' && value !== null && 'status' in value && 'error' in value;

interface Transport {
  readonly baseUrl: string;
  readonly accessToken: () => string | null;
}

const transport: { current: Transport } = {
  current: { baseUrl: '', accessToken: () => null },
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

/** The mutator behind every generated request. Rejects with an `ApiFailure`. */
export const apiFetch = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  const { baseUrl, accessToken } = transport.current;
  const headers = new Headers(init.headers);
  const token = accessToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const response = await fetch(`${baseUrl}${url}`, { ...init, headers, credentials: 'include' });
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : undefined;
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a typed failure value
  if (!response.ok) throw failure(response.status, body);
  return body as T;
};
