import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Shown } from './domain/page';
import { parseJson } from './http';

const recordSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('push'),
    key: z.string(),
    receivedAt: z.string(),
    token: z.string(),
    chatId: z.number(),
    text: z.string(),
    count: z.number(),
  }),
  z.object({ type: z.literal('invalid'), token: z.string() }),
]);
type Record_ = z.infer<typeof recordSchema>;

export interface Store {
  readonly pushes: () => readonly Shown[];
  readonly has: (key: string) => boolean;
  /** False when the key was already shown. */
  readonly accept: (key: string, push: Shown) => boolean;
  readonly isInvalid: (token: string) => boolean;
  readonly invalidate: (token: string) => void;
  readonly clear: () => void;
}

/**
 * An append-only file, so that restarting the service forgets neither delivered keys
 * nor invalidated tokens.
 */
export const createStore = (directory: string): Store => {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'pushes.jsonl');
  const keys = new Set<string>();
  const invalid = new Set<string>();
  let pushes: Shown[] = [];
  const apply = (record: Record_): void => {
    if (record.type === 'invalid') {
      invalid.add(record.token);
      return;
    }
    const { key, receivedAt, token, chatId, text, count } = record;
    keys.add(key);
    pushes.push({ receivedAt, token, chatId, text, count });
  };
  let saved = '';
  try {
    saved = readFileSync(file, 'utf8');
  } catch {
    saved = '';
  }
  for (const line of saved.split('\n').filter(Boolean)) {
    // A killed process may leave its last line half written: it never answered for it.
    const record = recordSchema.safeParse(parseJson(line));
    if (record.success) apply(record.data);
  }
  if (saved !== '' && !saved.endsWith('\n')) appendFileSync(file, '\n');
  const write = (record: Record_): void => {
    appendFileSync(file, `${JSON.stringify(record)}\n`);
    apply(record);
  };
  return {
    pushes: () => pushes,
    has: (key) => keys.has(key),
    accept: (key, push) => {
      if (keys.has(key)) return false;
      write({ type: 'push', key, ...push });
      return true;
    },
    isInvalid: (token) => invalid.has(token),
    invalidate: (token) => {
      if (!invalid.has(token)) write({ type: 'invalid', token });
    },
    clear: () => {
      writeFileSync(file, '');
      keys.clear();
      invalid.clear();
      pushes = [];
    },
  };
};
