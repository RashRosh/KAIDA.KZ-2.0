import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { seedDatabase } from '../../src/db/seed';

const execFileAsync = promisify(execFile);

const POSTGRES_IMAGE = 'postgres:18';
const TOOLS_TEST_IMAGE = 'kaida-tools:ph2-backup-test';
const PHOTO_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

async function resolveBinary(name: string): Promise<string | null> {
  for (const dir of ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin']) {
    const candidate = path.join(dir, name);
    try {
      const info = await stat(candidate);
      if (info.isFile() && (info.mode & 0o111) !== 0) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

async function buildRestrictedBinDir(binDir: string): Promise<void> {
  await mkdir(binDir, { recursive: true });
  const tools = [
    'awk', 'basename', 'bash', 'cat', 'chmod', 'cp', 'cut', 'date', 'dirname',
    'docker', 'env', 'find', 'git', 'grep', 'head', 'id', 'ln', 'ls', 'mkdir',
    'mktemp', 'mv', 'printf', 'pwd', 'readlink', 'realpath', 'rm', 'rmdir',
    'sed', 'sh', 'sleep', 'sort', 'stat', 'tail', 'touch', 'tr', 'uname', 'wc',
  ];
  for (const tool of tools) {
    const target = await resolveBinary(tool);
    if (target) {
      await symlink(target, path.join(binDir, tool));
    }
  }
}

async function waitForPostgres(container: string, user: string, password: string, database: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await execFileAsync('docker', [
        'exec',
        '-e', `PGPASSWORD=${password}`,
        container,
        'psql', '-h', '127.0.0.1', '-U', user, '-d', database, '-tAc', 'SELECT 1',
      ]);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`PostgreSQL container ${container} did not become TCP-ready in time.`);
}

describe('PH2 autonomous VPS backup rotation without host Node/pnpm (rotate-backups.sh)', () => {
  it(
    'is executable (100755), enforces 0700 directory permissions, creates a consistent R2 bundle with PATH stripped of node/pnpm, prunes expired bundles, and passes backup:restore + backup:verify',
    async () => {
      const repoRoot = process.cwd();
      const scriptPath = path.join(repoRoot, 'ops', 'deployment', 'scripts', 'rotate-backups.sh');

      // 1. Must carry executable permission bit (100755 in Git).
      const scriptStat = await stat(scriptPath);
      expect(scriptStat.mode & 0o111, 'rotate-backups.sh must have executable permission bits (100755)').not.toBe(0);

      const suffix = randomBytes(4).toString('hex');
      const srcContainer = `kaida-ph2-bkp-src-${suffix}`;
      const dstContainer = `kaida-ph2-bkp-dst-${suffix}`;
      const dbUser = 'kaida_bkp';
      const dbPassword = 'Bk91Lm4Qx7Vn3Rt8Kb5w';
      const srcDbName = 'kaida_bkp_src';
      const dstDbName = 'kaida_bkp_dst';

      const workDir = await mkdtemp(path.join(tmpdir(), `kaida-ph2-bkp-${suffix}-`));
      const binDir = path.join(workDir, 'bin');
      const sourcePhotosDir = path.join(workDir, 'source-photos');
      const backupRootDir = path.join(workDir, 'backups');
      const restoredPhotosDir = path.join(workDir, 'restored-photos');

      try {
        await buildRestrictedBinDir(binDir);
        // Verify neither node nor pnpm exists in our stripped PATH.
        await expect(
          execFileAsync('/bin/sh', ['-c', 'command -v node || command -v pnpm'], {
            env: { NODE_ENV: 'test', PATH: binDir },
          }),
        ).rejects.toThrow();

        // Build current tools image (16 MiB maxBuffer for cold CI BuildKit output).
        await execFileAsync(
          'docker',
          ['build', '--target', 'tools', '--build-arg', 'GIT_SHA=ph2-test', '-t', TOOLS_TEST_IMAGE, '.'],
          { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 },
        );

        // Start isolated source PostgreSQL 18 container on an ephemeral loopback port (never 5432).
        await execFileAsync('docker', [
          'run', '-d', '--name', srcContainer,
          '-p', '127.0.0.1:0:5432',
          '-e', `POSTGRES_USER=${dbUser}`,
          '-e', `POSTGRES_PASSWORD=${dbPassword}`,
          '-e', `POSTGRES_DB=${srcDbName}`,
          POSTGRES_IMAGE,
        ]);
        await waitForPostgres(srcContainer, dbUser, dbPassword, srcDbName);

        const portOut = (await execFileAsync('docker', ['port', srcContainer, '5432/tcp'])).stdout.trim();
        const hostPort = Number(portOut.split('\n')[0]!.split(':').pop());
        expect(hostPort).toBeGreaterThan(1024);
        expect(hostPort).not.toBe(5432);

        const srcPool = new Pool({
          connectionString: `postgresql://${dbUser}:${dbPassword}@127.0.0.1:${hostPort}/${srcDbName}`,
          max: 2,
        });
        try {
          const srcDb = drizzle({ client: srcPool }) as unknown as Database;
          await migrate(srcDb, { migrationsFolder: './drizzle/migrations' });
          await seedDatabase(srcDb, new Date('2026-12-20T04:00:00Z'));

          const ownerUserId = '91000000-0000-4000-8000-000000000001';
          await srcPool.query(
            `INSERT INTO users (id, phone_e164, created_at)
             VALUES ($1, '+77019990001', '2026-12-20T04:00:00Z')`,
            [ownerUserId],
          );
          await srcPool.query(
            `INSERT INTO photos (id, owner_user_id, width, height, created_at)
             VALUES ($1, $2, 100, 100, '2026-12-20T04:00:00Z')`,
            [PHOTO_ID, ownerUserId],
          );
        } finally {
          await srcPool.end();
        }

        const shardDir = path.join(sourcePhotosDir, PHOTO_ID.slice(0, 2));
        await mkdir(shardDir, { recursive: true });
        await writeFile(path.join(shardDir, `${PHOTO_ID}.display.webp`), 'display-webp');
        await writeFile(path.join(shardDir, `${PHOTO_ID}.thumb.webp`), 'thumb-webp');

        // Start backup root intentionally with looser 0755 permissions and an expired 20-day-old bundle.
        await mkdir(backupRootDir, { mode: 0o755 });
        await chmod(backupRootDir, 0o755);
        const expiredBundle = path.join(backupRootDir, 'kaida-backup-20261101-040000');
        await mkdir(expiredBundle, { mode: 0o700 });
        const expiredManifest = path.join(expiredBundle, 'manifest.json');
        await writeFile(expiredManifest, '{"formatVersion":1}\n');
        const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
        await utimes(expiredManifest, twentyDaysAgo, twentyDaysAgo);

        // 2. Execute rotate-backups.sh directly with PATH stripped of node and pnpm.
        const runResult = await execFileAsync(scriptPath, [], {
          cwd: workDir,
          env: {
            NODE_ENV: 'test',
            PATH: binDir,
            HOME: workDir,
            KAIDA_BACKUP_ROOT: backupRootDir,
            KAIDA_BACKUP_RETENTION_DAYS: '14',
            KAIDA_DB_CONTAINER: srcContainer,
            KAIDA_PHOTOS_HOST_DIR: sourcePhotosDir,
            KAIDA_REPO_DIR: repoRoot,
            KAIDA_TOOLS_IMAGE: TOOLS_TEST_IMAGE,
          },
        });
        expect(runResult.stdout).toContain('Creating backup bundle:');
        expect(runResult.stdout).toContain('kept=1, deleted=1.');

        // 3. Verify 0700 permissions on both KAIDA_BACKUP_ROOT and the created bundle directory.
        const rootMode = (await stat(backupRootDir)).mode & 0o777;
        expect(rootMode).toBe(0o700);

        const entries = (await readdir(backupRootDir)).filter((name) => name.startsWith('kaida-backup-'));
        expect(entries).toHaveLength(1);
        const newBundleDir = path.join(backupRootDir, entries[0]!);
        expect(entries[0]).not.toBe('kaida-backup-20261101-040000');

        const bundleMode = (await stat(newBundleDir)).mode & 0o777;
        expect(bundleMode).toBe(0o700);

        const manifest = JSON.parse(await readFile(path.join(newBundleDir, 'manifest.json'), 'utf8')) as {
          formatVersion: number;
          photoRows: number;
          photoFiles: number;
          tableRows: Record<string, number>;
        };
        expect(manifest.formatVersion).toBe(1);
        expect(manifest.photoRows).toBe(1);
        expect(manifest.photoFiles).toBe(2);
        expect(manifest.tableRows.offers).toBe(2);

        // 4. Verify the bundle restores and verifies 100% cleanly via standard R2 CLI into a fresh PG 18 container.
        await execFileAsync('docker', [
          'run', '-d', '--name', dstContainer,
          '-e', `POSTGRES_USER=${dbUser}`,
          '-e', `POSTGRES_PASSWORD=${dbPassword}`,
          '-e', `POSTGRES_DB=${dstDbName}`,
          POSTGRES_IMAGE,
        ]);
        await waitForPostgres(dstContainer, dbUser, dbPassword, dstDbName);

        const restoreOut = await execFileAsync(
          'pnpm',
          [
            'backup:restore',
            '--bundle', newBundleDir,
            '--db-container', dstContainer,
            '--photos', restoredPhotosDir,
          ],
          { cwd: repoRoot },
        );
        expect(restoreOut.stdout).toContain('Restore OK and verified:');

        const verifyOut = await execFileAsync(
          'pnpm',
          [
            'backup:verify',
            '--bundle', newBundleDir,
            '--db-container', dstContainer,
            '--photos', restoredPhotosDir,
          ],
          { cwd: repoRoot },
        );
        expect(verifyOut.stdout).toContain('Verified:');
      } finally {
        await execFileAsync('docker', ['rm', '-f', srcContainer, dstContainer]).catch(() => undefined);
        await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    180_000,
  );
});
