import { sql } from 'drizzle-orm';
import { getDatabase, type Database } from '../../../db/client';
import { queryWords } from '../../offers/title/offer-title';
import { getWordFormDictionary } from '../../search/word-forms/word-forms';
import {
  findCatalogFuzzySuggestionCandidates,
  findCatalogSuggestionCandidates,
} from '../infrastructure/products.repository';
import {
  FUZZY_MAX_QUERY_WORDS,
  FUZZY_MIN_WORD_LENGTH,
  rankSuggestions,
  type ProductSuggestion,
} from './rank-suggestions';

export const SUGGESTION_LIMIT = 5;
export const SUGGESTION_STATEMENT_TIMEOUT_MS = 500;

export type { ProductSuggestion };

type SuggestionDatabase = Pick<Database, 'execute'> & Partial<Pick<Database, 'transaction'>>;

function collectWordForms(words: string[]): Map<string, readonly string[]> {
  const dictionary = getWordFormDictionary();
  const wordForms = new Map<string, readonly string[]>();
  for (const word of words) {
    const forms = dictionary.formsOf(word);
    if (forms !== null && forms.length > 0) {
      wordForms.set(word, forms);
    }
  }
  return wordForms;
}

async function runSuggestionPasses(
  executor: Pick<Database, 'execute'>,
  words: string[],
  locale: 'ru' | 'kk',
): Promise<ProductSuggestion[]> {
  const wordForms = collectWordForms(words);

  // Pass 1: exact, prefix (tiers 1–6) and verified word forms (tiers 7–8).
  const pass1Candidates = await findCatalogSuggestionCandidates(executor, words, locale, { wordForms });
  const pass1Ranked = rankSuggestions(pass1Candidates, words, SUGGESTION_LIMIT, { allowFuzzy: false });
  if (pass1Ranked.length >= SUGGESTION_LIMIT) {
    return pass1Ranked;
  }

  // Pass 2: typo-tolerant RU/KK fuzzy (tiers 9–10) only when Pass 1 returned < 5 products and >= 1 word has len >= 3.
  if (words.length > FUZZY_MAX_QUERY_WORDS || !words.some((word) => word.length >= FUZZY_MIN_WORD_LENGTH)) {
    return pass1Ranked;
  }

  const pass2Candidates = await findCatalogFuzzySuggestionCandidates(executor, words, locale, { wordForms });
  if (pass2Candidates.length === 0) {
    return pass1Ranked;
  }

  return rankSuggestions([...pass1Candidates, ...pass2Candidates], words, SUGGESTION_LIMIT, { allowFuzzy: true });
}

// seller-showcase-editor + S15B-1 + B-FUZZY-SUGGEST: two-pass deterministic catalog suggestions (exact/prefix → word
// forms → bounded pg_trgm fuzzy) with statement_timeout <= 500 ms and zero search_events writes.
export async function suggestCatalogProducts(
  database: SuggestionDatabase = getDatabase(),
  input: string,
  locale: 'ru' | 'kk',
): Promise<ProductSuggestion[]> {
  const words = queryWords(input);
  if (words.length === 0) return [];

  if (typeof database.transaction === 'function') {
    return database.transaction(async (tx) => {
      await tx.execute(sql`select set_config('statement_timeout', ${String(SUGGESTION_STATEMENT_TIMEOUT_MS)}, true)`);
      return runSuggestionPasses(tx, words, locale);
    });
  }

  return runSuggestionPasses(database, words, locale);
}
