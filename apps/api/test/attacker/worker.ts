import { poll } from './poll';
import { startProcess, type Running } from './process';

export interface WorkerHandle {
  readonly process: () => Running;
  /** `kill -9`: no shutdown, no cleanup. */
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
}

export const startWorker = async (env: Record<string, string>): Promise<WorkerHandle> => {
  const launch = async () => {
    const running = startProcess('apps/worker', env);
    await poll(
      () => {
        if (!running.alive()) throw new Error(running.output());
        return running.output().includes('worker ready');
      },
      'the worker to start',
      30_000,
    );
    return running;
  };
  let current = await launch();
  return {
    process: () => current,
    kill: () => current.kill(),
    start: async () => {
      current = await launch();
    },
  };
};
