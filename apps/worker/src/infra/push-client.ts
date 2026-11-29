import type { PushRequest } from '@messenger/shared/push/request';
import { SIGNATURE_HEADER, signPush, TIMESTAMP_HEADER } from '@messenger/shared/push/signature';
import type { Env } from '../config/env.schema';

export type PushResult = 'delivered' | 'invalidToken';

export interface PushClient {
  /** Throws when the outcome is unknown or the service failed: send again. */
  readonly send: (request: PushRequest) => Promise<PushResult>;
}

export const createPushClient = (env: Env): PushClient => ({
  send: async (request) => {
    const body = JSON.stringify(request);
    const timestamp = String(Date.now());
    const response = await fetch(`${env.PUSH_STUB_URL}/push`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [TIMESTAMP_HEADER]: timestamp,
        [SIGNATURE_HEADER]: signPush(env.PUSH_SIGNING_SECRET, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(env.PUSH_TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.ok) return 'delivered';
    if (response.status === 410) return 'invalidToken';
    throw new Error(`push service answered ${response.status}`);
  },
});
