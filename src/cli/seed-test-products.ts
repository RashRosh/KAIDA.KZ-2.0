import 'dotenv/config';
import { createDatabase } from '../db/client';
import {
  applyTestProductsSeed,
  dryRunTestProductsSeed,
  rollbackTestProductsSeed,
} from '../modules/test-mode/seed-test-products.service';
import { DEFAULT_TEST_SEED_BATCH_ID } from '../modules/test-mode/synthetic-food-dataset';

function parseArgs(argv: readonly string[]): {
  mode: 'dry-run' | 'apply' | 'rollback';
  batchId: string;
} {
  let mode: 'dry-run' | 'apply' | 'rollback' | null = null;
  let batchId = DEFAULT_TEST_SEED_BATCH_ID;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--dry-run') {
      if (mode) throw new Error('Specify only one of --dry-run, --apply, or --rollback');
      mode = 'dry-run';
    } else if (arg === '--apply') {
      if (mode) throw new Error('Specify only one of --dry-run, --apply, or --rollback');
      mode = 'apply';
    } else if (arg === '--rollback') {
      if (mode) throw new Error('Specify only one of --dry-run, --apply, or --rollback');
      mode = 'rollback';
    } else if (arg === '--batch-id') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--batch-id requires a value');
      batchId = next;
      i += 1;
    } else if (arg.startsWith('--batch-id=')) {
      batchId = arg.slice('--batch-id='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!mode) {
    throw new Error('Usage: pnpm test-products:seed (--dry-run | --apply | --rollback) [--batch-id <id>]');
  }

  return { mode, batchId };
}

async function main(): Promise<void> {
  const { mode, batchId } = parseArgs(process.argv.slice(2));

  if (mode === 'dry-run') {
    const report = dryRunTestProductsSeed(batchId);
    console.log(JSON.stringify(report, null, 2));
    if (!report.valid) {
      process.exitCode = 1;
    }
    return;
  }

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, pool } = createDatabase(url, { max: 2 });
  try {
    if (mode === 'apply') {
      const result = await applyTestProductsSeed({ batchId, database: db });
      console.log(
        `test-products:seed apply batch=${result.batchId} status=${result.status} cards=${result.cardsCount} offers=${result.offersCount} sellers=${result.sellersCount} locations=${result.locationsCount} photos=${result.photosCount}`,
      );
      return;
    }

    const result = await rollbackTestProductsSeed({ batchId, database: db });
    console.log(
      `test-products:seed rollback batch=${result.batchId} status=${result.status} deletedCards=${result.deletedCards} deletedOffers=${result.deletedOffers} deletedPhotos=${result.deletedPhotos} deletedFiles=${result.deletedPhotoFiles} syntheticOwnerRemoved=${result.syntheticOwnerRemoved}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'test-products:seed failed.');
  process.exitCode = 1;
});
