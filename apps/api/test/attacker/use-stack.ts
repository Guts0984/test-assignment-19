import { afterAll, beforeAll } from 'vitest';
import { createStack, type Stack, type StackOptions } from './stack';

/** One stack for a test file. The returned function gives it once started. */
export const useStack = (options: StackOptions = {}): (() => Stack) => {
  let stack: Stack | undefined;
  beforeAll(async () => {
    stack = await createStack(options);
  });
  afterAll(() => stack?.stop());
  return () => {
    if (!stack) throw new Error('the stack is not running');
    return stack;
  };
};
