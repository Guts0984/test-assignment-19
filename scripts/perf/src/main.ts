import { Pool } from 'pg';
import { measureBigGroup } from './big-group';
import { measureBudgets } from './budgets';
import { env } from './config/env';
import { table, verdict, type Row } from './domain/budget';
import { verifyState } from './verify-state';

const log = (line: string) => void process.stdout.write(`${line}\n`);

/**
 * `pnpm perf` measures the request budgets, `pnpm perf big-group` the 10 000 member
 * group, and `pnpm verify:state` recounts all stored state from scratch.
 */
const main = async (): Promise<number> => {
  const db = new Pool({ connectionString: env.DATABASE_URL, max: 4 });
  const command = process.argv[2];
  if (command === 'verify-state') {
    const broken = await verifyState(db, log);
    await db.end();
    log(broken === 0 ? 'PASS' : 'FAIL');
    return broken === 0 ? 0 : 1;
  }
  const rows: readonly Row[] =
    command === 'big-group' ? await measureBigGroup(db, log) : await measureBudgets(db);
  await db.end();
  log(table(rows));
  const reportOnly = env.PERF_REPORT_ONLY === 'true';
  const passed = verdict(rows, reportOnly);
  if (reportOnly && rows.some((row) => !row.passed)) log('time limits reported, not enforced');
  log(passed ? 'PASS' : 'FAIL');
  return passed ? 0 : 1;
};

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
