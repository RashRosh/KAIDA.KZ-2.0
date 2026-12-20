import { validateOfferValidityPeriodHours } from '../config/offer-lifecycle.config';
import type { OfferStatus } from '../db/offers.table';

// seller-archive §4.1–§4.2: a card is in the archive when it has a switched-on point, every switched-on point is archived
// (≥ ACTUALITY_ARCHIVE_HOURS since its last confirmation) and the operator has not removed it. Nothing is stored: the
// archive date and the expiry are derived from the confirmations and the server settings, like the stage itself.

export const ARCHIVE_RETENTION_HOURS_DEFAULT = 720;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function readArchiveRetentionHours(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.ARCHIVE_RETENTION_HOURS;
  return raw === undefined || raw === '' ? ARCHIVE_RETENTION_HOURS_DEFAULT : validateOfferValidityPeriodHours(raw);
}

export type CardArchive = { archivedAt: string; expiresAt: string };

export type ArchiveSettings = { archiveHours: number; retentionHours: number; removed?: boolean };

export function cardArchive(
  offers: ReadonlyArray<{ status: OfferStatus; lastConfirmedAt: Date }>,
  now: Date,
  settings: ArchiveSettings,
): CardArchive | null {
  if (settings.removed) return null;
  const active = offers.filter((offer) => offer.status === 'active');
  if (active.length === 0) return null;
  const latest = Math.max(...active.map((offer) => offer.lastConfirmedAt.getTime()));
  const archivedAt = latest + settings.archiveHours * HOUR_MS;
  if (now.getTime() < archivedAt) return null;
  return {
    archivedAt: new Date(archivedAt).toISOString(),
    expiresAt: new Date(archivedAt + settings.retentionHours * HOUR_MS).toISOString(),
  };
}

// «Удалится через N дн.»: whole days up; under 24 h (or already past) — «Удалится сегодня».
export function archiveDaysLeft(expiresAt: string, now: Date): { today: boolean; days: number } {
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (left < DAY_MS) return { today: true, days: 0 };
  return { today: false, days: Math.ceil(left / DAY_MS) };
}
