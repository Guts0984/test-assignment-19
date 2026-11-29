import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JOB_PAYLOADS } from '@messenger/shared/jobs/registry';
import { SENDER_TRANSITIONS } from '@messenger/shared/message-state/sender';
import { SERVER_TRANSITIONS } from '@messenger/shared/message-state/server';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../env/env-files';

const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf8');
const readme = read('README.md');

/** Table rows as lists of cells, without padding and code marks. */
const rows = readme
  .split('\n')
  .filter((line) => line.startsWith('|'))
  .map((line) =>
    line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replaceAll('`', '')),
  );

const migrations = 'packages/db/prisma/migrations';
const sql = readdirSync(resolve(repoRoot, migrations), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => read(`${migrations}/${entry.name}/migration.sql`))
  .join('\n');

const named = [...sql.matchAll(/(?:CREATE (?:UNIQUE )?INDEX|CONSTRAINT) (\w+)/g)].map(
  (match) => match[1] ?? '',
);

describe('the README', () => {
  it('names every index and constraint of the database', () => {
    expect(named.length).toBeGreaterThan(50);
    expect([...new Set(named)].filter((name) => !readme.includes(`\`${name}\``))).toEqual([]);
  });

  it.each([
    ['sender', SENDER_TRANSITIONS],
    ['server', SERVER_TRANSITIONS],
  ])('lists every %s transition with its trigger', (_, transitions) => {
    for (const { from, to, trigger } of transitions) {
      expect(rows).toContainEqual([from, to, trigger]);
    }
  });

  it('has no transition that the code does not have', () => {
    const known = [...SENDER_TRANSITIONS, ...SERVER_TRANSITIONS].map((t) => t.trigger);
    const listed = rows.filter((cells) => cells.length === 3 && cells[0] !== 'From');
    const states = new Set(
      [...SENDER_TRANSITIONS, ...SERVER_TRANSITIONS].flatMap((t) => [t.from, t.to]),
    );
    const transitions = listed.filter(([from]) => states.has(from as never));
    expect(transitions.filter(([, , trigger]) => !known.includes(trigger ?? ''))).toEqual([]);
  });

  it('describes every background job', () => {
    for (const job of Object.keys(JOB_PAYLOADS)) {
      expect(rows.map((cells) => cells[0])).toContain(job);
    }
  });

  it.each([
    'Run',
    'Test',
    'Message order',
    'Change feed',
    'Unread',
    'Fan-out',
    'Background jobs',
    'Message states',
    'indexes and constraints',
    'Decisions',
    'Demo logins',
  ])('has a section on "%s"', (title) => {
    expect(
      readme
        .split('\n')
        .filter((line) => /^##+ /.test(line))
        .join('\n'),
    ).toContain(title);
  });

  it('gives the demo password of the example settings', () => {
    const password = /^SEED_DEMO_PASSWORD=(.+)$/m.exec(read('.env.example'))?.[1];
    expect(readme).toContain(password);
  });

  it('links only to files that exist', () => {
    const links = [...readme.matchAll(/\]\((?!https?:|#)([^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    for (const link of links) {
      expect(existsSync(resolve(repoRoot, link)), link).toBe(true);
    }
  });
});
