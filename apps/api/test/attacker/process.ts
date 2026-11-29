import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { poll } from './poll';

export const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') done(address.port);
        else fail(new Error('no port'));
      });
    });
  });

export interface Running {
  readonly output: () => string;
  /** SIGKILL, as `kill -9`: no shutdown hooks run. */
  readonly kill: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly alive: () => boolean;
}

const exited = (child: ChildProcess): Promise<void> =>
  new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      done();
      return;
    }
    child.once('exit', () => {
      done();
    });
  });

const started = new Set<ChildProcess>();

const kill = (children: Iterable<ChildProcess>): void => {
  for (const child of children) child.kill('SIGKILL');
};
process.once('exit', () => {
  kill(started);
});

/**
 * Marks the present moment. The returned function kills every service started after it
 * that still runs: a test that failed half-way leaves one behind, and it would go on
 * taking jobs from the shared Redis in later runs.
 */
export const watchProcesses = (): (() => void) => {
  const earlier = new Set(started);
  return () => {
    kill([...started].filter((child) => !earlier.has(child)));
  };
};

/** Runs a built service from `<app>/dist/main.js`. */
export const startProcess = (app: string, env: Record<string, string>): Running => {
  const root = resolve(__dirname, '../../../..');
  const child = spawn(process.execPath, [resolve(root, app, 'dist/main.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  started.add(child);
  child.once('exit', () => started.delete(child));
  let output = '';
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const alive = () => child.exitCode === null && child.signalCode === null;
  const signal = async (name: NodeJS.Signals) => {
    if (alive()) child.kill(name);
    await exited(child);
  };
  return {
    output: () => output,
    kill: () => signal('SIGKILL'),
    stop: () => signal('SIGTERM'),
    alive,
  };
};

export const waitForHttp = async (url: string, running: Running): Promise<void> => {
  await poll(
    async () => {
      if (!running.alive()) throw new Error(`process exited:\n${running.output()}`);
      return (await fetch(url)).ok;
    },
    `${url}\n${running.output()}`,
    30_000,
  );
};
