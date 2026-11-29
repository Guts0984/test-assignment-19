import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issuePushToken } from '@messenger/shared/push/token';
import { freePort, startProcess, waitForHttp } from './process';

export interface Arrived {
  readonly token: string;
  readonly chatId: number;
  readonly text: string;
  readonly count: number;
  readonly receivedAt: string;
}

export interface PushStub {
  readonly url: string;
  /** A token as the service would issue it. */
  readonly token: () => string;
  readonly received: (token?: string) => Promise<Arrived[]>;
  readonly chaos: (enabled: boolean) => Promise<void>;
  readonly invalidate: (token: string) => Promise<void>;
  readonly setLatency: (ms: number) => Promise<void>;
  readonly failNext: (count: number, how: 'error' | 'silence') => Promise<void>;
  readonly stop: () => Promise<void>;
}

/** The real push stub in its own process, driven through its control endpoint. */
export const startPushStub = async (env: Record<string, string>): Promise<PushStub> => {
  const port = await freePort();
  const directory = mkdtempSync(join(tmpdir(), 'stub-'));
  const url = `http://127.0.0.1:${port}`;
  const running = startProcess('services/push-stub', {
    ...env,
    PUSH_STUB_PORT: String(port),
    PUSH_STUB_DATA_DIR: directory,
  });
  await waitForHttp(`${url}/health`, running);
  const headers = { authorization: `Bearer ${env['PUSH_STUB_ADMIN_TOKEN'] ?? ''}` };
  const command = async (body: object) => {
    const reply = await fetch(`${url}/admin`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!reply.ok) throw new Error(`push stub refused ${JSON.stringify(body)}`);
  };
  return {
    url,
    token: () => issuePushToken(env['PUSH_TOKEN_SECRET'] ?? '', randomUUID()),
    received: async (token) => {
      const reply = await fetch(`${url}/admin`, { headers });
      const { pushes } = (await reply.json()) as { pushes: Arrived[] };
      return token === undefined ? pushes : pushes.filter((push) => push.token === token);
    },
    chaos: (enabled) => command({ command: 'chaos', enabled }),
    invalidate: (token) => command({ command: 'invalidate', token }),
    setLatency: (ms) => command({ command: 'latency', ms }),
    failNext: (count, how) => command({ command: 'failNext', count, how }),
    stop: async () => {
      await running.kill();
      rmSync(directory, { recursive: true, force: true });
    },
  };
};
