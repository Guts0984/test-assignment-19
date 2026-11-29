import { useState } from 'react';
import { errorText } from './form-errors';

/** Runs a request from a button: reports failure, and prevents double clicks. */
export const useAction = (after?: () => unknown) => {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (task: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      await task();
      await after?.();
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, problem };
};
