import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import { sellerKk } from '../../src/i18n/dictionaries/seller.kk';
import { sellerRu } from '../../src/i18n/dictionaries/seller.ru';
import { loadDictionary, translate } from '../../src/i18n/dictionaries';
import { kk, ru } from '../../src/i18n/messages';
import { WEEKDAYS } from '../../src/modules/locations/hours/opening-hours';
import { LOCATION_TYPES } from '../../src/modules/locations/contracts/location.contract';
import { REMOVAL_REASONS } from '../../src/modules/moderation/contracts/moderation.contract';
import { REPORT_REASONS } from '../../src/modules/moderation/contracts/report.contract';
import { PROBLEM_REASONS } from '../../src/modules/moderation/contracts/visit-outcome.contract';
import { searchSortDirectionSchema, searchSortModeSchema } from '../../src/modules/search/contracts/search.contract';
import type { SellerInputMethod } from '../../src/app/seller/_components/input-hub';

// Step 3.3 O-PERF-I18N. The split must not change a single text: the hashes
// below are of the full ru/kk dictionaries as they stood on main before the
// split (canonical JSON of [key, value] pairs sorted by key).
const BASE_HASH = {
  ru: 'f443fe83b651e9c20b634e2241c1fd0235f8bfb6d2b72f525614265210576766',
  kk: 'd27013f2bebc97c41e76b977e674d52415e753f2ee626d4181cc925e316a8abf',
} as const;

function canonicalHash(dictionary: Record<string, string>): string {
  const pairs = Object.keys(dictionary).sort().map((key) => [key, dictionary[key]]);
  return createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
}

const SELLER_INPUT_METHODS: SellerInputMethod[] = ['manual', 'text', 'voice', 'photo', 'price-list'];
const plural = (prefix: string) => ['one', 'few', 'many'].map((form) => `${prefix}.${form}`);

describe('perf-i18n: dictionaries split by surface and language', () => {
  it('keeps every text exactly as it was before the split', () => {
    expect(Object.keys(ru)).toHaveLength(1427);
    expect(canonicalHash(ru)).toBe(BASE_HASH.ru);
    expect(canonicalHash(kk)).toBe(BASE_HASH.kk);
  });

  it('gives each surface the same keys in both languages, with no overlap', () => {
    expect(Object.keys(buyerKk).sort()).toEqual(Object.keys(buyerRu).sort());
    expect(Object.keys(sellerKk).sort()).toEqual(Object.keys(sellerRu).sort());
    const buyerKeys = new Set(Object.keys(buyerRu));
    expect(Object.keys(sellerRu).filter((key) => buyerKeys.has(key))).toEqual([]);
    for (const [key, value] of Object.entries({ ...buyerKk, ...sellerKk })) {
      expect(value.trim(), `${key} kk`).not.toBe('');
    }
  });

  it('keeps every dynamically built buyer key in the buyer dictionary', () => {
    const sortModes = searchSortModeSchema.options.filter((mode) => mode !== 'relevance');
    const keys = [
      ...[...new Set([...PROBLEM_REASONS, ...REPORT_REASONS])].map((reason) => `report.reason.${reason}`),
      ...WEEKDAYS.map((day) => `hours.day.${day}`),
      ...plural('fav.count'),
      ...plural('sellerPoints.offersCount'),
      ...plural('actuality.days'),
      ...plural('offer.ratingCount'),
      ...sortModes.flatMap((mode) => searchSortDirectionSchema.options.map((dir) => `search.order.${mode}.${dir}`)),
      ...['distance', 'price', 'actuality', 'default'].map((name) => `search.criterion.${name}`),
      ...['Known', 'Unknown'].flatMap((kind) => [`search.empty${kind}Title`, `search.empty${kind}Hint`]),
      ...[1, 2, 3, 4].flatMap((n) => [`help.section${n}Title`, `help.section${n}Body`]),
    ];
    const missing = keys.filter((key) => !(key in buyerRu) || !(key in buyerKk));
    expect(missing).toEqual([]);
  });

  it('keeps every dynamically built seller key in what the seller cabinet loads', () => {
    const keys = [
      ...REMOVAL_REASONS.flatMap((reason) => [`removal.short.${reason}`, `removal.text.${reason}`]),
      ...PROBLEM_REASONS.map((reason) => `complaints.reason.${reason}`),
      ...LOCATION_TYPES.map((type) => `points.type.${type}`),
      ...SELLER_INPUT_METHODS.flatMap((method) => {
        const name = method === 'price-list' ? 'priceList' : method;
        return [`source.${name}`, `source.${name}Hint`];
      }),
      ...['', '0', '2', '7', '14'].flatMap((n) => [`actuality.how${n}`, `actuality.how${n}Text`]).filter((key) => key !== 'actuality.howText'),
      // Plural forms built by card-model.ts `pluralKey(base, count)` → `${base}.${one|few|many}`.
      ...['showcase.points', 'points.cards', 'card.willCreate', 'card.willChange', 'card.summary', 'confirm.willPublish',
        'actuality.days', 'actuality.taskCount', 'actuality.taskHidden', 'actuality.bulkDone'].flatMap(plural),
    ];
    // The cabinet sees the seller dictionary and, behind it, the buyer one (SellerI18nProvider falls back).
    const missing = keys.filter((key) => !((key in sellerRu && key in sellerKk) || (key in buyerRu && key in buyerKk)));
    expect(missing).toEqual([]);
  });

  it('loads one language and one surface at a time', async () => {
    const buyer = await loadDictionary('buyer', 'kk');
    expect(buyer).toBe(buyerKk);
    expect(await loadDictionary('seller', 'ru')).toBe(sellerRu);
    expect(translate((key) => buyer[key as keyof typeof buyer], 'offer.ratingSummary', { ratings: 'x' })).toBe(buyerKk['offer.ratingSummary'].replaceAll('{ratings}', 'x'));
  });

  it('lets only the root layout and tests use the full dictionary', () => {
    const root = join(__dirname, '../../src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    walk(root);
    const importers = files
      .filter((file) => /from ['"][^'"]*i18n\/messages['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(root, file));
    expect(importers).toEqual(['app/layout.tsx']);
  });
});
