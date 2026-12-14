import 'dotenv/config';
import { Pool } from 'pg';
import { checkDbState } from './db-state';
import { assertIsolatedDatabase } from './isolation';

// R1: `tsx ops/local-bootstrap/check-db-state.ts <clean|demo>` — the read-only database-state check of the local bootstrap
// (the checks themselves are in db-state.ts).
const mode = process.argv[2];
if (mode !== 'clean' && mode !== 'demo') {
  console.error('Usage: tsx ops/local-bootstrap/check-db-state.ts <clean|demo>');
  process.exit(2);
}

const url = assertIsolatedDatabase();
const pool = new Pool({ connectionString: url, max: 1 });
let failures: string[] = [];

checkDbState(pool, mode)
  .then((found) => { failures = found; })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Database state check failed');
    failures.push('check crashed');
  })
  .finally(async () => {
    await pool.end();
    if (failures.length > 0) {
      console.error(`\n${failures.length} check(s) failed.`);
      process.exitCode = 1;
    } else {
      console.log(`\nDatabase state check (${mode}) passed.`);
    }
  });
