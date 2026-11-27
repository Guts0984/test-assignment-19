import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { boolVar, csvVar, intVar, portVar, ratioVar, secretVar, textVar } from './fields';
import { parseEnv } from './parse-env';

const schema = z.object({
  SECRET: secretVar(),
  PORT: portVar(3000),
  LIMIT: intVar(20, 1),
  RATE: ratioVar(0.5),
  FLAG: boolVar(false),
  LIST: csvVar(),
  NAME: textVar('x'),
});
const secret = 's'.repeat(16);

describe('parseEnv', () => {
  it('applies defaults to non-sensitive variables and freezes the result', () => {
    const result = parseEnv(schema, { SECRET: secret, PORT: '', LIST: '' });
    expect(result).toEqual({
      ok: true,
      value: {
        SECRET: secret,
        PORT: 3000,
        LIMIT: 20,
        RATE: 0.5,
        FLAG: false,
        LIST: [],
        NAME: 'x',
      },
    });
    expect(result.ok && Object.isFrozen(result.value)).toBe(true);
  });

  it.each([undefined, '', 'short'])('rejects a missing or weak secret: %s', (value) => {
    expect(parseEnv(schema, { SECRET: value }).ok).toBe(false);
  });

  it.each([
    ['PORT', '0'],
    ['PORT', '65536'],
    ['PORT', 'abc'],
    ['LIMIT', '0'],
    ['LIMIT', '1.5'],
    ['RATE', '1.1'],
    ['FLAG', 'yes'],
  ])('rejects %s=%s', (name, value) => {
    const result = parseEnv(schema, { SECRET: secret, [name]: value });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(name);
  });

  it('never prints the offending value', () => {
    const result = parseEnv(schema, { SECRET: 'hunter2' });
    expect(!result.ok && result.error).not.toContain('hunter2');
  });

  it('splits and trims lists', () => {
    const result = parseEnv(schema, { SECRET: secret, LIST: ' a, b ,,c ' });
    expect(result.ok && result.value.LIST).toEqual(['a', 'b', 'c']);
  });
});
