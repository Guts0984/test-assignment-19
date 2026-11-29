import { z } from 'zod';
import { publicEnv } from '../../config/env.public';
import { devicesRegisterPushToken } from '../../shared/api/generated/devices/devices';
import type { LocalDb } from '../../shared/idb/database';

const tokenSchema = z.object({ token: z.string().min(1) });

/**
 * Gets this device a token from the push service and registers it. Repeated at every
 * start: the server may have dropped the token as invalid.
 */
export const registerPush = async (db: LocalDb): Promise<void> => {
  const stored = z.string().safeParse(await db.get('meta', 'pushToken'));
  let token = stored.success ? stored.data : null;
  if (!token) {
    const url = `${publicEnv.NEXT_PUBLIC_PUSH_STUB_PATH}/tokens`;
    const reply = await fetch(url, { method: 'POST' });
    if (!reply.ok) return;
    token = tokenSchema.parse(await reply.json()).token;
    await db.put('meta', token, 'pushToken');
  }
  await devicesRegisterPushToken({ token });
};

/** The short name under which the push service's page lists this device. */
export const pushDeviceName = (token: string): string => token.split('.')[1] ?? '';
