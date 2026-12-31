import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import { sellerKk } from '../../src/i18n/dictionaries/seller.kk';
import { sellerRu } from '../../src/i18n/dictionaries/seller.ru';
import { kk, ru } from '../../src/i18n/messages';

// UI-37-01..03: Guard against mixed RU/KK strings, leaked Russian service fragments in KK dictionaries
// or JSX attributes (placeholder/title/aria-label), and dictionary bundle budget regressions.

const ROOT = join(__dirname, '..', '..');
const FORBIDDEN_RUSSIAN_FRAGMENTS = [
  'необязательно',
  'Выбрана автоматически',
  'Подтвердить',
  'Закрыть',
  'Назад',
] as const;

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) results.push(...collectTsxFiles(full));
    else if (name.endsWith('.tsx')) results.push(full);
  }
  return results;
}

describe('UI-37-01..03: RU/KK parity, zero Russian leaks in KK, and buyer bundle budget', () => {
  it('maintains 100% key parity and non-empty values across buyer and seller RU/KK dictionaries', () => {
    expect(Object.keys(buyerKk).sort()).toEqual(Object.keys(buyerRu).sort());
    expect(Object.keys(sellerKk).sort()).toEqual(Object.keys(sellerRu).sort());

    for (const [key, value] of Object.entries({ ...buyerRu, ...sellerRu })) {
      expect(value.trim(), `${key} ru`).not.toBe('');
    }
    for (const [key, value] of Object.entries({ ...buyerKk, ...sellerKk })) {
      expect(value.trim(), `${key} kk`).not.toBe('');
    }
  });

  it('contains zero leaked Russian service fragments in KK dictionary values', () => {
    const leaks: string[] = [];
    for (const [key, value] of Object.entries({ ...buyerKk, ...sellerKk })) {
      for (const fragment of FORBIDDEN_RUSSIAN_FRAGMENTS) {
        if (value.includes(fragment)) {
          leaks.push(`${key}: "${fragment}" in "${value}"`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it('contains zero hardcoded Russian service fragments in buyer and seller JSX placeholder/title/aria-label attributes', () => {
    const scanDirs = [
      join(ROOT, 'src/app/(buyer)'),
      join(ROOT, 'src/app/_components'),
      join(ROOT, 'src/app/seller'),
    ];
    const attrPattern = /\b(?:placeholder|title|aria-label)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
    const leaks: string[] = [];

    for (const dir of scanDirs) {
      for (const file of collectTsxFiles(dir)) {
        const source = readFileSync(file, 'utf8');
        for (const match of source.matchAll(attrPattern)) {
          const rawValue = match[1] ?? match[2] ?? '';
          for (const fragment of FORBIDDEN_RUSSIAN_FRAGMENTS) {
            if (rawValue.includes(fragment)) {
              leaks.push(`${relative(ROOT, file)}: "${rawValue}"`);
            }
          }
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it('folds AuthModal copy into buyer dictionaries and keeps buyer dictionary share <= 25%', () => {
    const authModalSource = readFileSync(join(ROOT, 'src/app/_components/AuthModal.tsx'), 'utf8');
    expect(authModalSource).not.toContain('AUTH_COPY');

    const fullBytes = Buffer.byteLength(JSON.stringify(ru)) + Buffer.byteLength(JSON.stringify(kk));
    const buyerRuBytes = Buffer.byteLength(JSON.stringify(buyerRu));
    const buyerKkBytes = Buffer.byteLength(JSON.stringify(buyerKk));
    expect(buyerRuBytes).toBeLessThanOrEqual(fullBytes * 0.25);
    expect(buyerKkBytes).toBeLessThanOrEqual(fullBytes * 0.25);
  });
});
