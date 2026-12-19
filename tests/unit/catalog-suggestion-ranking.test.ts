import { describe, expect, it } from 'vitest';
import { queryWords } from '../../src/modules/offers/title/offer-title';
import { rankSuggestions, suggestionLevel, type SuggestionCandidate } from '../../src/modules/catalog/application/rank-suggestions';

// S15B-1: deterministic relevance of catalog suggestions.

const name = (id: string, text: string, display = text): SuggestionCandidate => ({ id, name: display, matched: text, kind: 'name' });
const alias = (id: string, text: string, display: string): SuggestionCandidate => ({ id, name: display, matched: text, kind: 'alias' });
const rank = (candidates: SuggestionCandidate[], query: string, limit = 5) => rankSuggestions(candidates, queryWords(query), limit).map((s) => s.id);

describe('suggestionLevel', () => {
  const words = queryWords('баран');
  it('orders exact name, exact alias, leading name, leading alias, inner name, inner alias', () => {
    expect(suggestionLevel(name('1', 'Баран'), words)).toBe(1);
    expect(suggestionLevel(alias('1', 'баран', 'X'), words)).toBe(2);
    expect(suggestionLevel(name('1', 'Баранина для плова'), words)).toBe(3);
    expect(suggestionLevel(alias('1', 'баранья нога', 'X'), words)).toBe(4);
    expect(suggestionLevel(name('1', 'Мясо барана'), words)).toBe(5);
    expect(suggestionLevel(alias('1', 'мясо барана', 'X'), words)).toBe(6);
  });
  it('keeps the closed word-prefix eligibility: substrings and one-letter words do not match', () => {
    expect(suggestionLevel(name('1', 'Баранина'), queryWords('аранина'))).toBeNull();
    expect(suggestionLevel(name('1', 'Баранина'), queryWords('б'))).toBeNull();
    expect(suggestionLevel(name('1', 'Мёд горный'), queryWords('мед гор'))).toBe(3);
  });
});

describe('rankSuggestions', () => {
  const pool = [
    name('a', 'Барабулька'), name('b', 'Бараний рубец'), name('c', 'Бараний фарш'), name('d', 'Баранина для плова'),
    name('e', 'Баранина'), name('f', 'Барбарис'), alias('e', 'мясо барана', 'Баранина'),
  ];
  it('puts the shorter, more general match first instead of alphabetical order', () => {
    expect(rank(pool, 'баран')).toEqual(['e', 'c', 'b', 'd']);
    expect(rank(pool, 'баранина')).toEqual(['e', 'd']);
  });
  it('lets a strong match beat a weak one regardless of order, one suggestion per product, at most the limit', () => {
    expect(rank([name('x', 'Мясо барана'), name('y', 'Баранина')], 'баран')).toEqual(['y', 'x']);
    expect(rank([alias('p', 'мясо барана', 'P'), name('p', 'Баранина')], 'баран')).toEqual(['p']);
    expect(rank(pool, 'бар', 3)).toHaveLength(3);
  });
  it('is deterministic whatever the candidate order, with display name then id as tie-breakers', () => {
    const tied = [name('2', 'Яблоко', 'Яблоко'), name('1', 'Яблоко', 'Яблоко'), name('3', 'Ябло', 'Ябло')];
    expect(rank(tied, 'ябл')).toEqual(['3', '1', '2']);
    expect(rank([...tied].reverse(), 'ябл')).toEqual(['3', '1', '2']);
    expect(rank([...pool].reverse(), 'баран')).toEqual(rank(pool, 'баран'));
  });
});

// B-FUZZY-SUGGEST: tiers 7–8 (word forms) and 9–10 (RU/KK fuzzy with strict false-positive guards).
describe('B-FUZZY-SUGGEST tiers 7–10, RU/KK typos, and negative corpus', () => {
  it('assigns levels 7–8 to word forms and 9–10 to fuzzy, strictly below tiers 1–6', () => {
    expect(suggestionLevel(name('1', 'Помидоры'), queryWords('помидоров'))).toBe(7);
    expect(suggestionLevel(alias('1', 'помидоры', 'Томаты'), queryWords('помидоров'))).toBe(8);
    expect(suggestionLevel(name('1', 'Молоко'), queryWords('малако'))).toBe(9);
    expect(suggestionLevel(alias('1', 'молоко', 'Сүт'), queryWords('малако'))).toBe(10);

    // Exact/prefix (1–6) > word-form name (7) > word-form alias (8) > fuzzy name (9) > fuzzy alias (10)
    expect(rank([
      alias('wf-alias', 'помидоры', 'WF-Alias'),
      name('wf-long', 'Помидоры красные', 'WF-Long'),
      name('wf-short', 'Помидоры', 'WF-Short'),
      name('prefix', 'Помидоровый сок', 'Prefix'),
    ], 'помидоров')).toEqual(['prefix', 'wf-short', 'wf-long', 'wf-alias']);
    expect(rank([
      alias('fz-alias', 'молоко', 'FZ-Alias'),
      name('fz-name', 'Молоко', 'FZ-Name'),
      name('prefix', 'Малакозавод', 'Prefix'),
    ], 'малако')).toEqual(['prefix', 'fz-name', 'fz-alias']);
  });

  it('matches all contract RU and KK typo examples and multi-word typos', () => {
    const catalog: SuggestionCandidate[] = [
      name('milk', 'Молоко'),
      name('lamb', 'Баранина'),
      name('tomato', 'Помидоры'),
      name('potato', 'Картофель'),
      name('beef', 'Говядина'),
      name('cream', 'Сметана'),
      name('curd', 'Творог'),
      name('carrot', 'Морковь'),
      name('cucumber', 'Огурцы'),
      name('pear', 'Алмұрт'),
      name('lamb-kk', 'Қой еті'),
      name('milk-kk', 'Сүт'),
      name('beef-kk', 'Сиыр еті'),
      name('honey', 'Мёд горный'),
      name('apple', 'Яблоки'),
    ];

    expect(rank(catalog, 'малако')).toContain('milk');
    expect(rank(catalog, 'барнина')).toContain('lamb');
    expect(rank(catalog, 'бараина')).toContain('lamb');
    expect(rank(catalog, 'абранина')).toContain('lamb');
    expect(rank(catalog, 'помидры')).toContain('tomato');
    expect(rank(catalog, 'помидоров')).toContain('tomato');
    expect(rank(catalog, 'яблок')).toContain('apple');
    expect(rank(catalog, 'огурцов')).toContain('cucumber');
    expect(rank(catalog, 'кортофель')).toContain('potato');
    expect(rank(catalog, 'говядна')).toContain('beef');
    expect(rank(catalog, 'сметанна')).toContain('cream');
    expect(rank(catalog, 'твораг')).toContain('curd');
    expect(rank(catalog, 'морквь')).toContain('carrot');
    expect(rank(catalog, 'огурци')).toContain('cucumber');
    expect(rank(catalog, 'алмурт')).toContain('pear');
    expect(rank(catalog, 'қои')).toContain('lamb-kk');
    expect(rank(catalog, 'кой')).toContain('lamb-kk');
    expect(rank(catalog, 'сут')).toContain('milk-kk');
    expect(rank(catalog, 'сийр')).toContain('beef-kk');
    expect(rank(catalog, 'сиыр ет')).toContain('beef-kk');
    expect(rank(catalog, 'мед горнй')).toContain('honey');
  });

  it('rejects false positives including машина -> малина, аранина, and non-catalog noise', () => {
    const catalog: SuggestionCandidate[] = [
      name('raspberry', 'Малина'),
      name('lamb', 'Баранина'),
      name('milk', 'Молоко'),
      name('tomato', 'Помидоры'),
      name('lemon', 'Лимон'),
      name('melon', 'Дыня'),
      name('cream', 'Сметана'),
      name('curd', 'Творог'),
      name('honey', 'Мёд горный'),
    ];
    for (const noise of ['машина', 'аранина', 'телефон', 'ноутбук', 'автобус', 'квартира', 'велосипед', 'ремонт', 'zzzzz', 'м']) {
      expect(rank(catalog, noise), `noise "${noise}"`).toEqual([]);
    }
  });

  it('caps fuzzy-corrected words at 2 per query and prefers higher similarity on equal length', () => {
    const threeWord = [name('1', 'Мёд горный алтайский')];
    expect(rank(threeWord, 'мед горнй алтайскй')).toEqual(['1']); // 2 fuzzy words + 1 exact
    expect(rank(threeWord, 'мид горнй алтайскй')).toEqual([]); // 3 fuzzy words -> rejected

    // Same level (9), same length (6): cheaper cost (0.5) beats higher cost (1.0)
    const milkTied = [name('far', 'Молоко'), name('near', 'Молако')];
    expect(rank(milkTied, 'малако')).toEqual(['near', 'far']);
  });
});
