import { getDatabase, type Database } from '../../../db/client';
import type { Locale } from '../../../i18n/config';
import {
  readOfferValidityPeriodHours,
  validateOfferValidityPeriodHours,
} from '../../offers/config/offer-lifecycle.config';
import { calculateOfferCutoff, systemClock, type Clock } from '../../offers/lifecycle/offer-lifecycle';
import type { SearchExample } from '../contracts/search.contract';
import { findLiveSearchExamples } from '../infrastructure/search.repository';

// UI-25-01/02/03: returns up to 5 real products that currently have >= 1 active buyer-visible offer.
export async function listLiveSearchExamples(
  options: {
    database?: Database;
    clock?: Clock;
    validityPeriodHours?: number;
    locale?: Locale;
    limit?: number;
  } = {},
): Promise<SearchExample[]> {
  const database = options.database ?? getDatabase();
  const validityPeriodHours = options.validityPeriodHours === undefined
    ? readOfferValidityPeriodHours()
    : validateOfferValidityPeriodHours(options.validityPeriodHours);
  const now = (options.clock ?? systemClock)();
  const cutoff = calculateOfferCutoff(now, validityPeriodHours);
  return findLiveSearchExamples(database, cutoff, options.locale ?? 'ru', options.limit ?? 5);
}
