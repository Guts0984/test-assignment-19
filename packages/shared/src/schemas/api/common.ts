import { z } from 'zod';

export const idSchema = z.number().int().positive();
/** Ids and seqs arriving in paths and query strings. */
export const idParam = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const instantSchema = z.iso.datetime();
/** The largest value of a Postgres `integer` column. */
export const MAX_INT32 = 2_147_483_647;

// eslint-disable-next-line no-control-regex -- rejecting NUL is the point
const NUL = /\u0000/;

/** Text Postgres can store: no NUL bytes and no unpaired surrogates. */
export const storableText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !NUL.test(text) && !/\p{Surrogate}/u.test(text), {
      error: 'contains characters that cannot be stored',
    });
