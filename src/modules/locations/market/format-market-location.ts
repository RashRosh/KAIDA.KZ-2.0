import type { Locale } from '../../../i18n/config';

// B-MARKET-TEXT (docs/slices/market-text §3.4): the seller's voluntary text place inside a market, as one pure function
// for every surface (buyer projection on the server, the seller's own list in the cabinet). It is a description by the
// Seller, never a verified place on a market scheme: no label here says otherwise.

export type MarketLocationParts = {
  // the KAIDA directory entry, when one is chosen
  market: { nameRu: string; nameKk: string } | null;
  // D-1 = A: «Другой рынок», shown as the Seller wrote it (no translation)
  customName: string | null;
  pavilion: string | null;
  row: string | null;
  stall: string | null;
  landmark: string | null;
};

export type FormattedMarketLocation = {
  // D-3 = B: the only part a compact result card shows
  marketName: string | null;
  // «Зелёный базар · пав. 2, ряд 4, место 15» — the detail screens
  summaryLine: string | null;
  // «Ориентир: …» — a line of its own on the detail screens, never cut into the summary
  landmarkLine: string | null;
};

const LABELS: Record<Locale, { pavilion: string; row: string; stall: string; landmark: string }> = {
  ru: { pavilion: 'пав.', row: 'ряд', stall: 'место', landmark: 'Ориентир' },
  kk: { pavilion: 'пав.', row: 'қатар', stall: 'орын', landmark: 'Бағдар' },
};

// A value that already starts with its own label word («Павильон 2», «пав. 2», «Бутик 15») is shown as written.
// Only the label word itself and its short case forms count, and the word must end there (a space, a digit, a dot,
// «№», the end…): «Павлин» is a name, not «пав.», and «рядом со входом» is not the label «ряд».
const END = '(?=$|[^\\p{L}])';
const SELF_LABELLED = {
  pavilion: new RegExp(`^(?:павильон(?:а|е|ы)?|пав\\.?|сектор(?:а|е)?|секция|секции|корпус(?:а|е)?|блок(?:а|е)?|зал(?:а|е)?)${END}`, 'iu'),
  row: new RegExp(`^(?:ряд(?:а|у|ы)?|қатар(?:ы)?|катар(?:ы)?|линия|линии)${END}`, 'iu'),
  stall: new RegExp(`^(?:место|мест\\.?|бутик(?:а|е|и)?|контейнер(?:а|е)?|киоск(?:а|е)?|бокс(?:а|е)?|отдел(?:а|е)?|прилавок|прилавка|лавка|лавке|точка|стол|орын(?:ы)?|дүкен(?:і)?|№)${END}`, 'iu'),
};

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed : null;
}

function part(value: string | null, label: string, selfLabelled: RegExp): string | null {
  const text = clean(value);
  if (text === null) return null;
  return selfLabelled.test(text) ? text : `${label} ${text}`;
}

export function formatMarketLocation(place: MarketLocationParts | null | undefined, locale: Locale): FormattedMarketLocation | null {
  if (!place) return null;
  const labels = LABELS[locale];
  const marketName = place.market
    ? clean(locale === 'kk' ? place.market.nameKk : place.market.nameRu)
    : clean(place.customName);
  const parts = [
    part(place.pavilion, labels.pavilion, SELF_LABELLED.pavilion),
    part(place.row, labels.row, SELF_LABELLED.row),
    part(place.stall, labels.stall, SELF_LABELLED.stall),
  ].filter((value): value is string => value !== null);
  const inside = parts.length ? parts.join(', ') : null;
  const summaryLine = marketName && inside ? `${marketName} · ${inside}` : marketName ?? inside;
  const landmark = clean(place.landmark);
  const landmarkLine = landmark ? `${labels.landmark}: ${landmark}` : null;
  if (summaryLine === null && landmarkLine === null) return null;
  return { marketName, summaryLine, landmarkLine };
}
