import 'dotenv/config';
import { createDatabase } from '../db/client';
import { getWordFormDictionary } from '../modules/search/word-forms/word-forms';
import { syncWordFormGroups } from '../modules/search/word-forms/sync-word-form-groups';

// perf-search-geo: fills word_form_groups from word-forms.v1.csv (a separate CC BY-SA 3.0 data file, never embedded in a
// migration) and refreshes offers.search_groups. Run by `pnpm db:migrate` after the migrations; safe to repeat.
async function main() {
  const url = process.env.MIGRATOR_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { pool } = createDatabase(url, { statementTimeoutMs: 0 });
  try {
    const dictionary = getWordFormDictionary();
    const result = await syncWordFormGroups(pool, dictionary);
    console.log(`Word forms synced: ${dictionary.formCount} forms in ${dictionary.groupCount} groups; ${result.formsUpserted} written, ${result.formsDeleted} removed, ${result.offersUpdated} offers updated.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Word-form sync failed');
  process.exitCode = 1;
});
