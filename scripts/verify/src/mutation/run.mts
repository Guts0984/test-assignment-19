/**
 * `pnpm mutation`: switches each protection off in turn and requires its tests to
 * fail. The source is restored after every mutation, also when interrupted.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { MUTATIONS, type Mutation } from './mutations.mts';

// pnpm starts scripts of the root package in the repository root.
const root = process.cwd();
const say = (line: string) => process.stdout.write(`${line}\n`);

const pnpm = (args: readonly string[]) =>
  spawnSync('pnpm', [...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 27 });

const build = () => pnpm(['--filter', '!@messenger/web', '-r', 'build']).status === 0;

/** True only if the code built, tests ran and at least one of them failed. */
const detects = (mutation: Mutation): boolean => {
  if (!build()) {
    say('  the mutated code did not build');
    return false;
  }
  const run = pnpm(['--filter', mutation.pkg, 'exec', 'vitest', 'run', ...mutation.tests]);
  const failed = /Tests\s+.*?(\d+) failed/.exec(stripVTControlCharacters(run.stdout));
  say(failed ? `  ${failed[1]} test(s) failed` : '  every test passed');
  return run.status !== 0 && failed !== null;
};

const attempt = (mutation: Mutation): boolean => {
  const path = resolve(root, mutation.file);
  const original = readFileSync(path, 'utf8');
  if (!original.includes(mutation.find)) {
    say('  the code to mutate was not found');
    return false;
  }
  const restore = () => {
    writeFileSync(path, original);
  };
  process.once('SIGINT', restore);
  process.once('SIGTERM', restore);
  try {
    writeFileSync(
      path,
      original.replace(mutation.find, () => mutation.replace),
    );
    return detects(mutation);
  } finally {
    restore();
    process.removeListener('SIGINT', restore);
    process.removeListener('SIGTERM', restore);
  }
};

const wanted = process.argv[2];
const chosen = MUTATIONS.filter((m) => !wanted || m.protection.includes(wanted));
const missed = chosen.filter((mutation) => {
  say(`mutation: ${mutation.protection} (${mutation.tests.join(', ')})`);
  return !attempt(mutation);
});
// Leave built code that matches the restored sources.
build();
const passed = chosen.length > 0 && missed.length === 0;
say(
  passed
    ? `PASS: all ${chosen.length} disabled protections were caught`
    : `FAIL: ${missed.length} of ${chosen.length} not caught: ${missed.map((m) => m.protection).join('; ')}`,
);
process.exitCode = passed ? 0 : 1;
