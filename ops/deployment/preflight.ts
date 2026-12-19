import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createDatabase } from '../../src/db/client';
import { loadSourceProtection } from '../../src/modules/identity/source/source-protection';
import { sourceWorkerHealthy } from '../../src/modules/identity/source/source.repository';
import { checkRuntimeEnvironment, formatFinding, hasErrors, type Finding } from './preflight-rules';
import { productionKbMatches, readProductionKbState } from './production-kb-state';

// R3 + P2 + P3 `pnpm deploy:preflight`: configuration and state checks inside the tools container, after the database is up
// and the migrations and the Production KB import have run. Prints findings only; never prints a secret or connection string.

async function main(): Promise<number> {
  const findings: Finding[] = checkRuntimeEnvironment(process.env);
  const add = (level: Finding['level'], code: string, message: string) => findings.push({ level, code, message });

  if (!hasErrors(findings)) {
    const directory = process.env.PHOTO_STORAGE_DIR as string;
    const probe = path.join(directory, `.preflight-${randomUUID()}`);
    try {
      await writeFile(probe, 'ok');
      await rm(probe);
      add('info', 'photos-writable', 'The photo directory is writable.');
    } catch {
      add('error', 'photos-writable', 'The photo directory is missing or not writable by the application user.');
    }
    const publicDirectory = process.env.PUBLIC_PHOTO_DIR;
    if (publicDirectory) {
      const publicProbe = path.join(publicDirectory, `.preflight-${randomUUID()}`);
      try {
        await writeFile(publicProbe, 'ok');
        await rm(publicProbe);
        add('info', 'public-photos-writable', 'The public photo directory is writable.');
      } catch {
        add('error', 'public-photos-writable', 'The public photo directory is missing or not writable by the application user.');
      }
    }

    const { db, pool } = createDatabase(process.env.DATABASE_URL as string);
    try {
      await pool.query('select 1');
      add('info', 'database', 'The database answers.');
      const journal = JSON.parse(await readFile(path.join('drizzle', 'migrations', 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
      const rows = (await pool.query<{ hash: string }>('select hash from drizzle.__drizzle_migrations order by created_at')).rows;
      const hashes = await Promise.all(journal.entries.map(async ({ tag }) => createHash('sha256').update(await readFile(path.join('drizzle', 'migrations', `${tag}.sql`), 'utf8')).digest('hex')));
      const applied = rows.length;
      if (applied === hashes.length && rows.every((row, i) => row.hash === hashes[i])) add('info', 'migrations', `All ${applied} migrations are applied and match this checkout.`);
      else add('error', 'migrations', `Applied migrations: ${applied}, expected ${journal.entries.length}. Run the migrate step.`);
      const kb = await readProductionKbState(pool);
      // the default package (Production KB v2), the one the import step installs
      if (productionKbMatches(kb)) {
        add('info', 'catalog', `Production KB installed (${kb.products} products, ${kb.kbAliases} aliases, ${kb.categories} categories).`);
      } else {
        add('error', 'catalog', 'Production KB does not match the approved package. Run the import step.');
      }

      if ((process.env.IDENTITY_OTP_SOURCE_PROTECTION ?? 'off').trim() === 'trusted-proxy') {
        try {
          const sourceConfig = loadSourceProtection(process.env);
          if (sourceConfig && await sourceWorkerHealthy(db, sourceConfig)) {
            add('info', 'otp-source-worker', 'OTP source cleanup worker heartbeat is healthy.');
          } else {
            add('warn', 'otp-source-worker', 'OTP source cleanup worker heartbeat is missing or stale (>15 min). Ensure otp-source-cleanup is running before live OTP traffic.');
          }
        } catch {
          add('error', 'otp-source-worker', 'OTP source protection configuration could not be validated online.');
        }
      }
    } catch {
      add('error', 'database', 'The database is unreachable or its schema is incomplete (no details are printed on purpose).');
    } finally {
      await pool.end().catch(() => undefined);
    }
  }

  for (const finding of findings) console.log(formatFinding(finding));
  return hasErrors(findings) ? 2 : 0;
}

main().then(
  (code) => { process.exitCode = code; },
  () => { console.error('Preflight failed unexpectedly.'); process.exitCode = 3; },
);
