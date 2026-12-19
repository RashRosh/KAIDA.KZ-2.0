import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { locations } from '../db/locations.table';
import { markets } from '../db/markets.table';
import type { MarketLocationParts } from './format-market-location';
import { MarketNotFoundError } from './market-errors';

// B-MARKET-TEXT: reads of the KAIDA market directory and the one place where a point's market columns become the parts
// the formatter reads (every buyer read model selects them through `marketLocationSelection` and a LEFT JOIN on `marketJoinCondition`).

export type MarketDirectoryEntry = { id: string; slug: string; nameRu: string; nameKk: string; addressText: string };

type MarketDb = Pick<Database, 'select'>;

export function listActiveMarkets(db: MarketDb): Promise<MarketDirectoryEntry[]> {
  return db.select({ id: markets.id, slug: markets.slug, nameRu: markets.nameRu, nameKk: markets.nameKk, addressText: markets.addressText })
    .from(markets)
    .where(eq(markets.isActive, true))
    .orderBy(asc(markets.sortOrder), asc(markets.nameRu));
}

// A point may link only an active directory market; a removed or unknown id is refused before any write.
export async function assertActiveMarket(db: MarketDb, marketId: string | null | undefined): Promise<void> {
  if (!marketId) return;
  const rows = await db.select({ id: markets.id }).from(markets)
    .where(and(eq(markets.id, marketId), eq(markets.isActive, true)))
    .limit(1);
  if (rows.length === 0) throw new MarketNotFoundError();
}

// The columns of the point and its directory market (LEFT JOIN on the markets primary key; ≤ 15 rows).
export const marketLocationSelection = {
  marketNameRu: markets.nameRu,
  marketNameKk: markets.nameKk,
  marketCustomName: locations.marketCustomName,
  marketPavilion: locations.marketPavilion,
  marketRow: locations.marketRow,
  marketStall: locations.marketStall,
  marketLandmark: locations.marketLandmark,
};

export { markets };
export const marketJoinCondition = eq(markets.id, locations.marketId);

export type MarketLocationColumns = {
  marketNameRu: string | null;
  marketNameKk: string | null;
  marketCustomName: string | null;
  marketPavilion: string | null;
  marketRow: string | null;
  marketStall: string | null;
  marketLandmark: string | null;
};

export function marketPartsFromColumns(row: MarketLocationColumns): MarketLocationParts {
  return {
    market: row.marketNameRu !== null && row.marketNameKk !== null ? { nameRu: row.marketNameRu, nameKk: row.marketNameKk } : null,
    customName: row.marketCustomName,
    pavilion: row.marketPavilion,
    row: row.marketRow,
    stall: row.marketStall,
    landmark: row.marketLandmark,
  };
}
