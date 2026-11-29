import { z } from 'zod';
import { publicEnv } from '../../config/env.public';
import { authLogout } from '../../shared/api/generated/auth/auth';
import { configureTransport } from '../../shared/api/fetcher';
import { accessToken, authStore, createSessionKeeper } from '../../shared/auth/session';
import { clearLocalDb, openLocalDb, type LocalDb } from '../../shared/idb/database';

export interface Device {
  readonly db: LocalDb;
  readonly refresh: () => Promise<boolean>;
  /** Forgets the local data if it belongs to another account than `userId`. */
  readonly claim: (userId: number) => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly forget: () => Promise<void>;
}

/** Opens the local store and connects the session to the API client. */
export const openDevice = async (): Promise<Device> => {
  const db = await openLocalDb();
  const keeper = createSessionKeeper({
    load: () => db.get('meta', 'me'),
    save: async (me) => {
      if (me) await db.put('meta', me, 'me');
      else await db.delete('meta', 'me');
    },
  });
  configureTransport({
    baseUrl: publicEnv.NEXT_PUBLIC_API_BASE_URL,
    accessToken,
    refresh: keeper.refresh,
  });
  const forget = async () => {
    if ((await db.get('meta', 'userId')) !== undefined) await clearLocalDb(db);
  };
  return {
    db,
    refresh: keeper.refresh,
    claim: async (userId) => {
      const owner = z.number().safeParse(await db.get('meta', 'userId'));
      if (owner.success && owner.data !== userId) await clearLocalDb(db);
      await db.put('meta', userId, 'userId');
    },
    signOut: async () => {
      await authLogout().catch(() => undefined);
      await clearLocalDb(db);
      authStore.set({ status: 'signedOut' });
    },
    forget,
  };
};
