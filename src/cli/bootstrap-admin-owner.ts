import 'dotenv/config';
import { openSync, readSync, closeSync } from 'node:fs';
import { createDatabase } from '../db/client';
import { bootstrapAdminOwner } from '../modules/admin/application/admin-rbac.service';

// SLICE_CONTRACT §1.3:
// Root-only / owner-assisted CLI. Reads owner phone ONLY from env ASTAP_BOOTSTRAP_OWNER_PHONE
// or hidden /dev/tty prompt (never CLI args, never logged in full).
function readPhoneFromHiddenTty(): string {
  if (!process.stdin.isTTY) {
    throw new Error('Set ASTAP_BOOTSTRAP_OWNER_PHONE in environment or run interactively with a TTY.');
  }
  const ttyPath = process.platform === 'win32' ? 'CONIN$' : '/dev/tty';
  process.stderr.write('Enter verified OWNER phone (+7XXXXXXXXXX, input hidden): ');
  const fd = openSync(ttyPath, 'r');
  try {
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(true);
    }
    const chars: string[] = [];
    const buf = Buffer.alloc(1);
    while (true) {
      const n = readSync(fd, buf, 0, 1, null);
      if (n <= 0) break;
      const ch = buf.toString('utf8');
      if (ch === '\r' || ch === '\n') break;
      if (ch === '\u0003') {
        throw new Error('Aborted.');
      }
      if (ch === '\u007f' || ch === '\b') {
        chars.pop();
        continue;
      }
      chars.push(ch);
    }
    process.stderr.write('\n');
    return chars.join('').trim();
  } finally {
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(false);
    }
    closeSync(fd);
  }
}

async function main(): Promise<void> {
  if (process.argv.slice(2).some((arg) => !arg.startsWith('--reason='))) {
    throw new Error(
      'Do not pass phone numbers as CLI arguments. Use ASTAP_BOOTSTRAP_OWNER_PHONE env var or interactive TTY prompt.',
    );
  }

  const reasonArg = process.argv.slice(2).find((arg) => arg.startsWith('--reason='));
  const reason = reasonArg ? reasonArg.slice('--reason='.length).trim() || null : null;

  const envPhone = process.env.ASTAP_BOOTSTRAP_OWNER_PHONE?.trim();
  const phone = envPhone || readPhoneFromHiddenTty();
  if (!phone) {
    throw new Error('Owner phone is required.');
  }

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, pool } = createDatabase(url, { max: 2 });
  try {
    const result = await bootstrapAdminOwner(phone, { database: db, reason });
    console.log(
      `Bootstrapped OWNER role: userId=${result.userId} phone=${result.maskedPhone} grantedAt=${result.grantedAt}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Admin owner bootstrap failed.');
  process.exitCode = 1;
});
