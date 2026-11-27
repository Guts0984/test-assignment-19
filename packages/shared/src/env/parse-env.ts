import type { z } from 'zod';
import { err, ok, type Result } from '../result/result';

export type EnvSource = Readonly<Record<string, string | undefined>>;

/** Parses an environment. The error text names variables but never echoes their values. */
export const parseEnv = <S extends z.ZodType>(
  schema: S,
  source: EnvSource,
): Result<Readonly<z.infer<S>>, string> => {
  const parsed = schema.safeParse(source);
  if (parsed.success) return ok(Object.freeze(parsed.data));
  const lines = parsed.error.issues.map(
    (issue) => `  ${issue.path.join('.') || '(environment)'}: ${issue.message}`,
  );
  return err(`Invalid environment:\n${lines.join('\n')}`);
};
