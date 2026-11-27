import { z } from 'zod';

/** An empty variable (`NAME=`) counts as unset, so defaults and required checks apply. */
const blankAsUnset = <S extends z.ZodType>(schema: S) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

export const intVar = (fallback: number, min = 0) =>
  blankAsUnset(z.coerce.number().int().min(min).default(fallback));

export const ratioVar = (fallback: number) =>
  blankAsUnset(z.coerce.number().min(0).max(1).default(fallback));

export const portVar = (fallback: number) =>
  blankAsUnset(z.coerce.number().int().min(1).max(65_535).default(fallback));

export const textVar = (fallback: string) => blankAsUnset(z.string().default(fallback));

export const enumVar = <const V extends readonly [string, ...string[]]>(
  values: V,
  fallback: V[number],
) => blankAsUnset(z.enum(values).default(fallback as never));

export const boolVar = (fallback: boolean) =>
  blankAsUnset(
    z
      .enum(['true', 'false'])
      .default(fallback ? 'true' : 'false')
      .transform((value) => value === 'true'),
  );

export const csvVar = () =>
  blankAsUnset(
    z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0),
      ),
  );

/** Sensitive values have no default: startup fails when they are missing. */
export const secretVar = (minLength = 16) => blankAsUnset(z.string().min(minLength));

export const requiredUrlVar = () => blankAsUnset(z.url());
