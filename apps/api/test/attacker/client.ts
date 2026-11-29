import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';

export interface Reply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
  readonly text: string;
  readonly bytes: Buffer;
}

export interface Options {
  readonly body?: unknown;
  /** Sent as is, for malformed or oversized payloads. */
  readonly raw?: string | Buffer;
  readonly headers?: Record<string, string>;
  readonly token?: string;
}

export interface Client {
  readonly base: string;
  readonly request: (method: string, path: string, options?: Options) => Promise<Reply>;
  readonly get: (path: string, options?: Options) => Promise<Reply>;
  readonly post: (path: string, body?: unknown, options?: Options) => Promise<Reply>;
  readonly put: (path: string, body?: unknown, options?: Options) => Promise<Reply>;
  readonly patch: (path: string, body?: unknown, options?: Options) => Promise<Reply>;
  readonly del: (path: string, options?: Options) => Promise<Reply>;
  readonly cookie: (name: string) => string | undefined;
  readonly setCookie: (name: string, value: string) => void;
  /** The same client, addressed to another api copy. */
  readonly on: (base: string) => Client;
  readonly as: (token: string) => Client;
}

export interface ClientOptions {
  readonly base: string;
  /** Source address 127.0.0.N, so that the server sees distinct clients. */
  readonly ip?: string;
  readonly token?: string;
  readonly cookies?: Map<string, string>;
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** A real HTTP client with a cookie jar. It never throws on an HTTP status. */
export const createClient = (settings: ClientOptions): Client => {
  const cookies = settings.cookies ?? new Map<string, string>();
  const request: Client['request'] = (method, path, options = {}) =>
    new Promise((done, fail) => {
      const url = new URL(path, settings.base);
      const payload =
        options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
      const token = options.token ?? settings.token;
      const jar = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
      const outgoing = httpRequest(
        url,
        {
          method,
          localAddress: settings.ip,
          agent: false,
          headers: {
            'user-agent': 'attacker-harness',
            ...(payload === undefined
              ? {}
              : {
                  'content-type': 'application/json',
                  ...(options.headers?.['transfer-encoding']
                    ? {}
                    : { 'content-length': Buffer.byteLength(payload) }),
                }),
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(jar ? { cookie: jar } : {}),
            ...options.headers,
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('error', fail);
          incoming.on('end', () => {
            for (const line of incoming.headers['set-cookie'] ?? []) {
              const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
              if (value) cookies.set(name, value);
              else cookies.delete(name);
            }
            const bytes = Buffer.concat(chunks);
            const text = bytes.toString();
            done({
              status: incoming.statusCode ?? 0,
              headers: incoming.headers,
              body: parse(text),
              text,
              bytes,
            });
          });
        },
      );
      outgoing.on('error', fail);
      outgoing.end(payload);
    });
  return {
    base: settings.base,
    request,
    get: (path, options) => request('GET', path, options),
    post: (path, body, options) => request('POST', path, { ...options, body }),
    put: (path, body, options) => request('PUT', path, { ...options, body }),
    patch: (path, body, options) => request('PATCH', path, { ...options, body }),
    del: (path, options) => request('DELETE', path, options),
    cookie: (name) => cookies.get(name),
    setCookie: (name, value) => cookies.set(name, value),
    on: (base) => createClient({ ...settings, base, cookies }),
    as: (token) => createClient({ ...settings, token, cookies }),
  };
};
