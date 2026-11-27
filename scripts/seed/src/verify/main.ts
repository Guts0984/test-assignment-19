import { Client } from 'pg';
import { env } from '../config/env';
import { PROFILES } from '../domain/profile';
import { runChecks, seedChecks } from './checks';

const main = async (): Promise<void> => {
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    const results = await runChecks(client, seedChecks(PROFILES[env.SEED_PROFILE]));
    for (const { name, actual, passed } of results) {
      process.stdout.write(`${passed ? 'ok  ' : 'FAIL'} ${name}: ${actual}\n`);
    }
    const failed = results.filter((result) => !result.passed).length;
    process.stdout.write(`${results.length - failed}/${results.length} seed checks passed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
  } finally {
    await client.end();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
