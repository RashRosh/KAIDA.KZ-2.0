import { getDatabase, type Database } from '../../../db/client';
import { listActiveMarkets, type MarketDirectoryEntry } from './markets.repository';

// B-MARKET-TEXT: the active KAIDA market directory in its order (public reference data).
export function listMarketDirectory(dependencies: { database?: Database } = {}): Promise<MarketDirectoryEntry[]> {
  return listActiveMarkets(dependencies.database ?? getDatabase());
}
