import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_RETENTION_HOURS_DEFAULT,
  archiveDaysLeft,
  cardArchive,
  readArchiveRetentionHours,
} from '../../src/modules/offers/archive/archive';

// seller-archive §4.2: the archive date is the latest switched-on confirmation + ACTUALITY_ARCHIVE_HOURS, the expiry is
// that date + ARCHIVE_RETENTION_HOURS; «Удалится через N дн.» counts whole days up, «сегодня» under 24 h.

const H = 60 * 60 * 1000;
const now = new Date('2026-12-20T12:00:00Z');
const ago = (hours: number) => new Date(now.getTime() - hours * H);
const settings = { archiveHours: 336, retentionHours: 720 };

describe('ARCHIVE_RETENTION_HOURS', () => {
  it('defaults to 720 hours (30 days) and accepts only a positive integer', () => {
    expect(ARCHIVE_RETENTION_HOURS_DEFAULT).toBe(720);
    expect(readArchiveRetentionHours({})).toBe(720);
    expect(readArchiveRetentionHours({ ARCHIVE_RETENTION_HOURS: '' })).toBe(720);
    expect(readArchiveRetentionHours({ ARCHIVE_RETENTION_HOURS: '48' })).toBe(48);
    for (const bad of ['0', '-1', '1.5', 'x', '30d']) {
      expect(() => readArchiveRetentionHours({ ARCHIVE_RETENTION_HOURS: bad })).toThrow();
    }
  });
});

describe('cardArchive', () => {
  it('is null unless every switched-on point is archived (≥ 336 h)', () => {
    expect(cardArchive([{ status: 'active', lastConfirmedAt: ago(335) }], now, settings)).toBeNull();
    expect(cardArchive([
      { status: 'active', lastConfirmedAt: ago(400) },
      { status: 'active', lastConfirmedAt: ago(100) },
    ], now, settings)).toBeNull();
    expect(cardArchive([{ status: 'active', lastConfirmedAt: ago(336) }], now, settings)).not.toBeNull();
  });

  it('is null for a fully switched-off card or one removed by the operator (D-2 = A)', () => {
    expect(cardArchive([{ status: 'inactive', lastConfirmedAt: ago(2000) }], now, settings)).toBeNull();
    expect(cardArchive([{ status: 'active', lastConfirmedAt: ago(2000) }], now, { ...settings, removed: true })).toBeNull();
    expect(cardArchive([], now, settings)).toBeNull();
  });

  it('takes the latest switched-on confirmation: the moment the last point became archived', () => {
    const archive = cardArchive([
      { status: 'active', lastConfirmedAt: new Date('2026-11-20T08:00:00Z') },
      { status: 'active', lastConfirmedAt: new Date('2026-11-25T08:00:00Z') },
      // A switched-off point never moves the date.
      { status: 'inactive', lastConfirmedAt: new Date('2026-12-19T08:00:00Z') },
    ], now, settings);
    expect(archive).toEqual({ archivedAt: '2026-12-09T08:00:00.000Z', expiresAt: '2027-01-08T08:00:00.000Z' });
  });

  it('follows changed server settings', () => {
    const archive = cardArchive([{ status: 'active', lastConfirmedAt: new Date('2026-12-10T00:00:00Z') }], now, { archiveHours: 200, retentionHours: 48 });
    expect(archive).toEqual({ archivedAt: '2026-12-18T08:00:00.000Z', expiresAt: '2026-12-20T08:00:00.000Z' });
  });
});

describe('archiveDaysLeft', () => {
  const expiresAt = '2026-12-25T12:00:00.000Z';
  it('rounds whole days up and says «today» under 24 hours', () => {
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-20T12:00:00Z'))).toEqual({ today: false, days: 5 });
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-20T13:00:00Z'))).toEqual({ today: false, days: 5 });
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-21T11:00:00Z'))).toEqual({ today: false, days: 5 });
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-24T12:00:00Z'))).toEqual({ today: false, days: 1 });
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-24T12:00:01Z'))).toEqual({ today: true, days: 0 });
    expect(archiveDaysLeft(expiresAt, new Date('2026-12-26T00:00:00Z'))).toEqual({ today: true, days: 0 });
  });
});
