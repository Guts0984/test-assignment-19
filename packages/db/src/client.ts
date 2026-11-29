import { PrismaClient } from '@prisma/client';

export interface DbOptions {
  readonly url: string;
  readonly poolSize: number;
}

export type Db = PrismaClient;

export const createDb = ({ url, poolSize }: DbOptions): Db => {
  const withPool = new URL(url);
  withPool.searchParams.set('connection_limit', String(poolSize));
  withPool.searchParams.set('pool_timeout', '20');
  return new PrismaClient({ datasourceUrl: withPool.toString() });
};
export { Prisma } from '@prisma/client';
export type { Chat, Membership, Message, PushBatch, StoredFile } from '@prisma/client';
