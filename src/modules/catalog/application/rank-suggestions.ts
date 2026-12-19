import { offerTitleSearchText, titleMatchesQuery } from '../../offers/title/offer-title';
import { getWordFormDictionary, type WordFormDictionary } from '../../search/word-forms/word-forms';

// S15B-1 + B-FUZZY-SUGGEST: deterministic 10-tier relevance of catalog suggestions.
// Tiers 1–6: exact & word-prefix (S15B-1, unchanged).
// Tiers 7–8: verified word forms (word_form_groups / word-forms.v1.csv).
// Tiers 9–10: RU/KK typo-tolerant fuzzy with strict false-positive guards.

export const FUZZY_MIN_WORD_LENGTH = 3;
export const FUZZY_MAX_QUERY_WORDS = 6;
export const FUZZY_MAX_CORRECTED_WORDS = 2;

export type SuggestionCandidate = {
  id: string;
  name: string; // display name in the interface language
  matched: string; // the canonical / localized name or alias text that was matched
  kind: 'name' | 'alias';
};

export type ProductSuggestion = { id: string; name: string };

export type RankSuggestionsOptions = {
  allowFuzzy?: boolean;
  dictionary?: WordFormDictionary;
};

const KK_DIACRITICS: Readonly<Record<string, string>> = {
  ә: 'а',
  ғ: 'г',
  қ: 'к',
  ң: 'н',
  ө: 'о',
  ұ: 'у',
  ү: 'у',
  һ: 'х',
  і: 'и',
};

const PHONETIC_FOLD: Readonly<Record<string, string>> = {
  ...KK_DIACRITICS,
  ө: 'а',
  о: 'а',
  е: 'и',
  ы: 'и',
  й: 'и',
};

// Cheap phonetic / keyboard-adjacent vowel and glide pairs (cost 0.5).
// Consonants outside these pairs cost delete + insert = 2.0, blocking short-word false positives (e.g. машина -> малина).
const CHEAP_PAIRS = new Set(['ао', 'оа', 'еи', 'ие', 'иы', 'ыи', 'ий', 'йи', 'ый', 'йы']);

export function foldKazakhDiacritics(value: string): string {
  return value.replace(/[әғқңөұүһі]/gu, (ch) => KK_DIACRITICS[ch] ?? ch);
}

// Matches SQL: translate(replace(lower(text), 'ё', 'е'), 'әғқңөұүһіоеый', 'агкнауухиаиии')
export function foldSuggestionPhonetic(value: string): string {
  return value.replace(/[әғқңөұүһіоеый]/gu, (ch) => PHONETIC_FOLD[ch] ?? ch);
}

function charsCompatible(a: string, b: string): boolean {
  return a === b || CHEAP_PAIRS.has(a + b);
}

function firstLetterGuard(typedFolded: string, targetFolded: string): boolean {
  const t0 = typedFolded[0];
  const c0 = targetFolded[0];
  if (!t0 || !c0) return false;
  if (charsCompatible(t0, c0)) return true;
  if (typedFolded.length >= 4 && targetFolded.length >= 4) {
    const t1 = typedFolded[1]!;
    const c1 = targetFolded[1]!;
    if (charsCompatible(t0, c1) && charsCompatible(t1, c0)) return true;
  }
  return false;
}

function fuzzyCostLimit(wordLength: number): number {
  if (wordLength < FUZZY_MIN_WORD_LENGTH) return -1;
  if (wordLength === 3) return 0.5;
  if (wordLength <= 7) return 1;
  return 1.5;
}

function weightedDamerauCost(typed: string, target: string, limit: number): number {
  const n = typed.length;
  const m = target.length;
  if (Math.abs(n - m) > Math.floor(limit)) return Infinity;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  dp[0]![0] = 0;
  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      const here = dp[i]![j]!;
      if (here === Infinity || here > limit) continue;
      if (i < n && j < m) {
        const a = typed[i]!;
        const b = target[j]!;
        if (a === b) {
          dp[i + 1]![j + 1] = Math.min(dp[i + 1]![j + 1]!, here);
        } else if (CHEAP_PAIRS.has(a + b)) {
          dp[i + 1]![j + 1] = Math.min(dp[i + 1]![j + 1]!, here + 0.5);
        }
      }
      if (i < n) dp[i + 1]![j] = Math.min(dp[i + 1]![j]!, here + 1);
      if (j < m) dp[i]![j + 1] = Math.min(dp[i]![j + 1]!, here + 1);
      if (i + 1 < n && j + 1 < m && typed[i] === target[j + 1] && typed[i + 1] === target[j]) {
        dp[i + 2]![j + 2] = Math.min(dp[i + 2]![j + 2]!, here + 1);
      }
    }
  }
  const cost = dp[n]![m]!;
  return cost <= limit ? cost : Infinity;
}

export function fuzzyWordCost(typed: string, target: string): number {
  if (typed.length < FUZZY_MIN_WORD_LENGTH || target.length < FUZZY_MIN_WORD_LENGTH) return Infinity;
  const typedFolded = foldKazakhDiacritics(typed);
  const targetFolded = foldKazakhDiacritics(target);
  if (typedFolded === targetFolded) return 0.1;
  if (targetFolded.startsWith(typedFolded)) return 0.25;
  if (!firstLetterGuard(typedFolded, targetFolded)) return Infinity;
  const limit = fuzzyCostLimit(typedFolded.length);
  if (limit < 0) return Infinity;
  return weightedDamerauCost(typedFolded, targetFolded, limit);
}

type EvaluatedMatch = {
  level: number;
  length: number;
  similarity: number;
};

function matchesWordForm(word: string, titleWordSet: ReadonlySet<string>, dictionary: WordFormDictionary): boolean {
  const forms = dictionary.formsOf(word);
  return forms !== null && forms.some((form) => titleWordSet.has(form));
}

function evaluateSuggestionMatch(
  candidate: SuggestionCandidate,
  words: string[],
  options: RankSuggestionsOptions = {},
): EvaluatedMatch | null {
  if (words.length === 0) return null;
  const text = offerTitleSearchText(candidate.matched);
  if (text.length === 0) return null;
  const titleWords = text.split(' ');

  // Tiers 1–6 (S15B-1): exact & prefix matches.
  if (titleMatchesQuery(text, words)) {
    const exact = text === words.join(' ');
    const leading = words.length <= titleWords.length && words.every((word, index) => titleWords[index]!.startsWith(word));
    const base = exact ? 1 : leading ? 3 : 5;
    return {
      level: candidate.kind === 'name' ? base : base + 1,
      length: text.length,
      similarity: 1,
    };
  }

  const dictionary = options.dictionary ?? getWordFormDictionary();
  const titleWordSet = new Set(titleWords);

  // Tiers 7–8 (B-FUZZY-SUGGEST): verified word-forms match (with prefix allowed for other words).
  const allPrefixOrForm = words.every(
    (word) => titleWords.some((titleWord) => titleWord.startsWith(word)) || matchesWordForm(word, titleWordSet, dictionary),
  );
  if (allPrefixOrForm) {
    return {
      level: candidate.kind === 'name' ? 7 : 8,
      length: text.length,
      similarity: 1,
    };
  }

  // Tiers 9–10 (B-FUZZY-SUGGEST): typo-tolerant fuzzy match with strict false-positive guards.
  if (options.allowFuzzy === false) return null;
  if (words.length > FUZZY_MAX_QUERY_WORDS) return null;
  if (!words.some((word) => word.length >= FUZZY_MIN_WORD_LENGTH)) return null;

  let fuzzyCount = 0;
  let totalCost = 0;
  let totalTargetLen = 0;

  for (const word of words) {
    if (titleWords.some((titleWord) => titleWord.startsWith(word))) continue;
    if (matchesWordForm(word, titleWordSet, dictionary)) continue;

    if (word.length < FUZZY_MIN_WORD_LENGTH) {
      const folded = foldKazakhDiacritics(word);
      const kkMatched = titleWords.find((titleWord) => foldKazakhDiacritics(titleWord).startsWith(folded));
      if (!kkMatched) return null;
      fuzzyCount += 1;
      if (fuzzyCount > FUZZY_MAX_CORRECTED_WORDS) return null;
      totalCost += 0.1;
      totalTargetLen += kkMatched.length;
      continue;
    }

    let bestCost = Infinity;
    let bestLen = word.length;
    for (const titleWord of titleWords) {
      const cost = fuzzyWordCost(word, titleWord);
      if (cost < bestCost || (cost === bestCost && titleWord.length < bestLen)) {
        bestCost = cost;
        bestLen = titleWord.length;
      }
    }
    if (bestCost === Infinity) return null;
    fuzzyCount += 1;
    if (fuzzyCount > FUZZY_MAX_CORRECTED_WORDS) return null;
    totalCost += bestCost;
    totalTargetLen += bestLen;
  }

  if (fuzzyCount === 0) return null;
  const similarity = Math.max(0, 1 - totalCost / Math.max(1, totalTargetLen));
  return {
    level: candidate.kind === 'name' ? 9 : 10,
    length: text.length,
    similarity,
  };
}

// 1 exact name · 2 exact alias · 3 leading name · 4 leading alias · 5 word-prefix name · 6 alias ·
// 7 word-form name · 8 word-form alias · 9 fuzzy name · 10 fuzzy alias.
export function suggestionLevel(
  candidate: SuggestionCandidate,
  words: string[],
  options: RankSuggestionsOptions = {},
): number | null {
  return evaluateSuggestionMatch(candidate, words, options)?.level ?? null;
}

const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export function rankSuggestions(
  candidates: SuggestionCandidate[],
  words: string[],
  limit: number,
  options: RankSuggestionsOptions = {},
): ProductSuggestion[] {
  const best = new Map<string, { id: string; name: string; level: number; length: number; similarity: number }>();
  for (const candidate of candidates) {
    const match = evaluateSuggestionMatch(candidate, words, options);
    if (match === null) continue;
    const current = best.get(candidate.id);
    if (
      !current
      || match.level < current.level
      || (match.level === current.level && match.length < current.length)
      || (match.level === current.level && match.length === current.length && match.similarity > current.similarity)
    ) {
      best.set(candidate.id, {
        id: candidate.id,
        name: candidate.name,
        level: match.level,
        length: match.length,
        similarity: match.similarity,
      });
    }
  }
  return [...best.values()]
    .sort((a, b) => a.level - b.level
      || a.length - b.length
      || b.similarity - a.similarity
      || compare(offerTitleSearchText(a.name), offerTitleSearchText(b.name))
      || compare(a.id, b.id))
    .slice(0, limit)
    .map(({ id, name }) => ({ id, name }));
}
