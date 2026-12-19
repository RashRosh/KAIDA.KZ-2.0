import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import { seedDatabase } from '../../src/db/seed';
import { GET as getCatalogSuggestions } from '../../src/app/api/catalog/suggestions/route';
import { suggestCatalogProducts } from '../../src/modules/catalog/application/suggest-products';
import { importProductionKbPackage } from '../../src/modules/catalog/kb-import/production-kb-importer';
import { resetPublicRateLimiter } from '../../src/modules/perimeter/public-rate-limit';
import { syncWordFormGroups } from '../../src/modules/search/word-forms/sync-word-form-groups';
import { withMigrationTestDatabase } from './migration-test-database';

// B-FUZZY-SUGGEST: word forms, RU/KK fuzzy typos, negative corpus, p95 latency, rate limit 429, and 0 search_events.

describe('B-FUZZY-SUGGEST on Production KB v2 (PostgreSQL 18)', () => {
  const originalRateLimitMode = process.env.PUBLIC_RATE_LIMIT_MODE;
  const originalHmacSecret = process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX;

  afterEach(() => {
    resetPublicRateLimiter();
    if (originalRateLimitMode === undefined) delete process.env.PUBLIC_RATE_LIMIT_MODE;
    else process.env.PUBLIC_RATE_LIMIT_MODE = originalRateLimitMode;
    if (originalHmacSecret === undefined) delete process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX;
    else process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX = originalHmacSecret;
  });

  it('supports word forms, RU/KK typos, strict negative corpus, p95 <= 50 ms, and writes 0 search_events', async () => {
    await withMigrationTestDatabase({ name: 'kaida_fuzzy_suggest_test', maxConnections: 8 }, async (pool, migrationDb) => {
      await migrate(migrationDb, { migrationsFolder: './drizzle/migrations' });
      const db = migrationDb as Database;
      await seedDatabase(db, new Date('2026-10-05T00:00:00Z'));
      expect(await importProductionKbPackage(db)).toMatchObject({ products: 985, aliases: 985, categories: 44 });
      await syncWordFormGroups(pool);

      const names = async (query: string, locale: 'ru' | 'kk' = 'ru') =>
        (await suggestCatalogProducts(db, query, locale)).map((s) => s.name);

      // AC 3: word forms (tiers 7–8) — KB v2 canonical names are singular («Помидор», «Яблоко», «Огурец»)
      expect(await names('помидоров', 'ru')).toContain('Помидор');
      expect(await names('помидоров', 'kk')).toContain('Қызанақ');
      expect(await names('яблок', 'ru')).toContain('Яблоко');
      expect(await names('огурцов', 'ru')).toContain('Огурец');

      // AC 4: RU typos
      expect((await names('малако', 'ru')).some((name) => name.startsWith('Молоко'))).toBe(true);
      expect(await names('малако', 'ru')).toContain('Молоко коровье');
      expect(await names('барнина', 'ru')).toContain('Баранина');
      expect(await names('бараина', 'ru')).toContain('Баранина');
      expect(await names('абранина', 'ru')).toContain('Баранина');
      expect(await names('помидры', 'ru')).toContain('Помидор');
      expect(await names('кортофель', 'ru')).toContain('Картофель');
      expect(await names('говядна', 'ru')).toContain('Говядина');
      expect(await names('сметанна', 'ru')).toContain('Сметана');
      expect(await names('твораг', 'ru')).toContain('Творог');
      expect(await names('морквь', 'ru')).toContain('Морковь');
      expect(await names('огурци', 'ru')).toContain('Огурец');
      expect(await names('мед горнй', 'ru')).toContain('Мёд горный');

      // AC 4: KK / without diacritics
      expect(await names('алмурт', 'kk')).toContain('Алмұрт');
      expect(await names('алмурт', 'ru')).toContain('Груша');
      expect(await names('қои', 'kk')).toContain('Қой еті');
      expect(await names('кой', 'kk')).toContain('Қой еті');
      expect((await names('сут', 'kk')).some((name) => name.toLocaleLowerCase('ru').includes('сүт'))).toBe(true);
      expect(await names('сут', 'kk')).toContain('Сиыр сүті');
      expect(await names('сиыр ет', 'kk')).toContain('Сиыр еті');
      expect(await names('сийр', 'kk')).toContain('Сиыр еті');

      // AC 5: negative corpus (0 false positives)
      for (const noise of ['машина', 'телефон', 'ноутбук', 'автобус', 'квартира', 'велосипед', 'ремонт', 'zzzzz', 'аранина', 'б']) {
        expect(await names(noise, 'ru'), `RU noise "${noise}"`).toEqual([]);
        expect(await names(noise, 'kk'), `KK noise "${noise}"`).toEqual([]);
      }

      // AC 2: <= 5 unique products and 100% deterministic
      for (const q of ['малако', 'барнина', 'помидоров', 'алмурт', 'бар']) {
        const first = await suggestCatalogProducts(db, q, 'ru');
        const second = await suggestCatalogProducts(db, q, 'ru');
        expect(first.length).toBeLessThanOrEqual(5);
        expect(new Set(first.map((item) => item.id)).size).toBe(first.length);
        expect(second).toEqual(first);
      }

      // AC 6: p95 latency <= 50 ms on isolated PG 18 with Production KB v2 (warm connection pool)
      await suggestCatalogProducts(db, 'малако', 'ru');
      const benchmarkQueries: readonly [string, 'ru' | 'kk'][] = [
        ['бар', 'ru'], ['баран', 'ru'], ['мя', 'ru'], ['қой', 'kk'], ['мёд гор', 'ru'],
        ['помидоров', 'ru'], ['яблок', 'ru'], ['огурцов', 'ru'],
        ['малако', 'ru'], ['барнина', 'ru'], ['помидры', 'ru'], ['кортофель', 'ru'],
        ['говядна', 'ru'], ['сметанна', 'ru'], ['твораг', 'ru'], ['морквь', 'ru'],
        ['алмурт', 'kk'], ['қои', 'kk'], ['сут', 'kk'], ['машина', 'ru'],
      ];
      const durations: number[] = [];
      for (const [q, loc] of benchmarkQueries) {
        const t0 = performance.now();
        await suggestCatalogProducts(db, q, loc);
        durations.push(performance.now() - t0);
      }
      durations.sort((a, b) => a - b);
      const p95 = durations[Math.min(durations.length - 1, Math.ceil(durations.length * 0.95) - 1)]!;
      expect(p95).toBeLessThanOrEqual(50);

      // AC 8: 0 rows written to search_events
      const eventsCount = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM search_events');
      expect(Number(eventsCount.rows[0]!.count)).toBe(0);
    });
  }, 120000);

  it('enforces P3 catalog-suggestions rate limit (429 + Retry-After + no-store) in trusted-proxy mode', async () => {
    resetPublicRateLimiter();
    process.env.PUBLIC_RATE_LIMIT_MODE = 'trusted-proxy';
    process.env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX = 'd'.repeat(64);

    const makeRequest = (ip: string) =>
      new NextRequest('http://localhost:3100/api/catalog/suggestions?q=%D0%B1&locale=ru', {
        headers: { 'x-kaida-client-ip': ip },
      });

    for (let i = 0; i < 120; i += 1) {
      const response = await getCatalogSuggestions(makeRequest('198.51.100.77'));
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }

    const blocked = await getCatalogSuggestions(makeRequest('198.51.100.77'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('cache-control')).toBe('no-store');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const body = await blocked.json();
    expect(body).toEqual({ suggestions: [], error: { code: 'RATE_LIMITED' } });
    expect(JSON.stringify(body)).not.toContain('198.51.100.77');
  });
});
