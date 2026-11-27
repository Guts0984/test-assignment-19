import { Prisma } from '@prisma/client';

/** A deadlock or serialisation failure: running the transaction again succeeds. */
export const isTransient = (error: unknown): boolean => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return true;
    return /40P01|40001/.test(JSON.stringify(error.meta ?? {}));
  }
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /40P01|40001|deadlock detected/.test(error.message)
  );
};

/** Runs `work`, which must be one whole transaction, again after a transient failure. */
export const retryTransient = async <T>(work: () => Promise<T>, attempts = 3): Promise<T> => {
  for (let left = attempts - 1; ; left -= 1) {
    try {
      return await work();
    } catch (error) {
      if (left <= 0 || !isTransient(error)) throw error;
    }
  }
};
