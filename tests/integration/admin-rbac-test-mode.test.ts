import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/client';
import {
  bootstrapAdminOwner,
  grantSuperuser,
  listAdminRolesAndAudit,
  resolveAdminSession,
  revokeSuperuser,
  setAdminTestMode,
} from '../../src/modules/admin/application/admin-rbac.service';
import { resolveAdminTestModeFromTokens } from '../../src/modules/admin/application/test-mode-session';
import { recordBuyerActionEvent } from '../../src/modules/buyer-action-events/application/record-buyer-action-event';
import { findNearbyOffers } from '../../src/modules/discovery/application/find-nearby-offers';
import { putFavourite } from '../../src/modules/favourites/application/manage-favourites';
import { FavouriteUnavailable } from '../../src/modules/favourites/contracts/favourites.contract';
import { revealOperatorManualOtp } from '../../src/modules/identity/application/operator-manual-otp';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { readPhoto } from '../../src/modules/media/application/read-photo';
import { findPhotoAccess, listPublicPhotoIds } from '../../src/modules/media/infrastructure/photos.repository';
import { createDiskPhotoStorage } from '../../src/modules/media/storage/photo-storage';
import { loadReportContext, submitReport } from '../../src/modules/moderation/application/offer-reports';
import {
  loadOperatorCard,
  loadOperatorFeed,
  removeCard,
  restoreCard,
} from '../../src/modules/moderation/application/operator-post-check';
import { submitVisitOutcome } from '../../src/modules/moderation/application/visit-outcomes';
import { OperatorCardNotFoundError } from '../../src/modules/moderation/contracts/moderation.contract';
import { ReportError } from '../../src/modules/moderation/contracts/report.contract';
import { VisitOutcomeError } from '../../src/modules/moderation/contracts/visit-outcome.contract';
import { findExpiredArchivedCards } from '../../src/modules/offers/application/delete-archived-card';
import { resolveBuyerOfferRoute } from '../../src/modules/offers/application/resolve-buyer-offer-route';
import { findUntranslatedSellerComments } from '../../src/modules/offers/translation/translate-published-seller-comment';
import { findDueOffers, findSellerOwnerUserId } from '../../src/modules/reminders/infrastructure/reminders.repository';
import { getBuyerOffer } from '../../src/modules/search/application/get-buyer-offer';
import { getBuyerPointStorefront } from '../../src/modules/search/application/get-buyer-point-storefront';
import { getBuyerSellerPoints } from '../../src/modules/search/application/get-buyer-seller-points';
import { listLiveSearchExamples } from '../../src/modules/search/application/list-live-search-examples';
import { searchOffers } from '../../src/modules/search/application/search-offers';
import { typoVocabularyFor } from '../../src/modules/search/typo/typo-vocabulary';
import {
  applyTestProductsSeed,
  dryRunTestProductsSeed,
  rollbackTestProductsSeed,
} from '../../src/modules/test-mode/seed-test-products.service';
import {
  deterministicUuid,
  EXACT_SYNTHETIC_CARD_COUNT,
  EXACT_SYNTHETIC_OFFER_COUNT,
} from '../../src/modules/test-mode/synthetic-food-dataset';
import { connectTestDatabase } from './database';

let db: Database;
let pool: Awaited<ReturnType<typeof connectTestDatabase>>['pool'];
let photoTempDir: string;

const BATCH_ID = 'it-admin-rbac-food-v1';
const BASE_NOW = new Date('2026-12-15T10:00:00.000Z');
const ALMATY_CENTER = { latitude: 43.255, longitude: 76.93 };

const OWNER_USER = {
  id: '47000000-0000-4000-8000-000000000001',
  phone: '+77000994701',
  sessionId: '47000000-0000-4000-8000-000000000101',
  token: 'admin-rbac-it-owner-session-token-0001',
};
const SUPER_USER = {
  id: '47000000-0000-4000-8000-000000000002',
  phone: '+77000994702',
  sessionId: '47000000-0000-4000-8000-000000000102',
  token: 'admin-rbac-it-super-session-token-0002',
};
const LEGACY_USER = {
  id: '47000000-0000-4000-8000-000000000003',
  phone: '+77000994703',
  sessionId: '47000000-0000-4000-8000-000000000103',
  token: 'admin-rbac-it-legacy-session-token-0003',
};
const ORDINARY_USER = {
  id: '47000000-0000-4000-8000-000000000004',
  phone: '+77000994704',
  sessionId: '47000000-0000-4000-8000-000000000104',
  token: 'admin-rbac-it-ordinary-session-token-0004',
};
const UNVERIFIED_USER = {
  id: '47000000-0000-4000-8000-000000000005',
  phone: '+77000994705',
};

const ALL_USER_IDS = [OWNER_USER.id, SUPER_USER.id, LEGACY_USER.id, ORDINARY_USER.id, UNVERIFIED_USER.id];
const ALL_PHONES = [OWNER_USER.phone, SUPER_USER.phone, LEGACY_USER.phone, ORDINARY_USER.phone, UNVERIFIED_USER.phone];

async function cleanup() {
  await rollbackTestProductsSeed({ batchId: BATCH_ID, database: db, photoStorageDir: photoTempDir }).catch(() => undefined);
  // Defensive FK-safe cleanup of any batch rows created by these test users before deleting users.
  const batchRows = await pool.query<{ batch_id: string; synthetic_owner_user_id: string }>(
    'SELECT batch_id, synthetic_owner_user_id FROM test_seed_batches WHERE batch_id = $1 OR created_by_user_id = ANY($2::uuid[])',
    [BATCH_ID, ALL_USER_IDS],
  );
  const batchIds = [...new Set([BATCH_ID, ...batchRows.rows.map((r) => r.batch_id)])];
  const syntheticUserIds = [...new Set(batchRows.rows.map((r) => r.synthetic_owner_user_id))];
  await pool.query(
    'DELETE FROM offer_card_removals WHERE removed_by_user_id = ANY($1::uuid[]) OR restored_by_user_id = ANY($1::uuid[]) OR card_id IN (SELECT card_id FROM offers WHERE test_batch_id = ANY($2::text[]))',
    [ALL_USER_IDS, batchIds],
  );
  await pool.query(
    'DELETE FROM offer_photos WHERE offer_id IN (SELECT id FROM offers WHERE test_batch_id = ANY($1::text[]))',
    [batchIds],
  );
  await pool.query('DELETE FROM offers WHERE test_batch_id = ANY($1::text[])', [batchIds]);
  await pool.query('DELETE FROM photos WHERE test_batch_id = ANY($1::text[])', [batchIds]);
  await pool.query('DELETE FROM locations WHERE test_batch_id = ANY($1::text[])', [batchIds]);
  await pool.query('DELETE FROM sellers WHERE test_batch_id = ANY($1::text[])', [batchIds]);
  await pool.query('DELETE FROM test_seed_batches WHERE batch_id = ANY($1::text[])', [batchIds]);
  if (syntheticUserIds.length > 0) {
    await pool.query(
      'DELETE FROM users WHERE id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM test_seed_batches b WHERE b.synthetic_owner_user_id = users.id)',
      [syntheticUserIds],
    );
  }
  await pool.query('DELETE FROM admin_role_audit_log WHERE actor_user_id = ANY($1::uuid[]) OR target_user_id = ANY($1::uuid[])', [ALL_USER_IDS]);
  await pool.query('DELETE FROM admin_roles WHERE user_id = ANY($1::uuid[])', [ALL_USER_IDS]);
  await pool.query('DELETE FROM operator_feed_marks WHERE user_id = ANY($1::uuid[])', [ALL_USER_IDS]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [ALL_USER_IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[]) OR phone_e164 = ANY($2::text[])', [ALL_USER_IDS, ALL_PHONES]);
}

async function seedUsers() {
  const expiresAt = new Date(BASE_NOW.getTime() + 24 * 60 * 60_000);
  for (const user of [OWNER_USER, SUPER_USER, LEGACY_USER, ORDINARY_USER]) {
    await pool.query(
      'INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, $3)',
      [user.id, user.phone, BASE_NOW],
    );
    await pool.query(
      'INSERT INTO auth_sessions (id, user_id, token_digest, created_at, expires_at, step_up_verified_at) VALUES ($1, $2, $3, $4, $5, $4)',
      [user.sessionId, user.id, digestSessionToken(user.token), BASE_NOW, expiresAt],
    );
  }
  await pool.query(
    'INSERT INTO users (id, phone_e164, created_at) VALUES ($1, $2, $3)',
    [UNVERIFIED_USER.id, UNVERIFIED_USER.phone, BASE_NOW],
  );
}

beforeAll(async () => {
  photoTempDir = await mkdtemp(path.join(os.tmpdir(), 'astap-test-seed-it-'));
  const connection = await connectTestDatabase();
  db = connection.db;
  pool = connection.pool;
  await cleanup();
  await seedUsers();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  await rm(photoTempDir, { recursive: true, force: true });
});

describe('Admin RBAC lifecycle (OWNER / SUPERUSER / step-up / immediate revocation)', () => {
  it('bootstraps single verified OWNER, rejects unverified/unknown/second owner', async () => {
    // Unknown phone fails closed
    await expect(
      bootstrapAdminOwner('+77000994799', { database: db, clock: () => BASE_NOW }),
    ).rejects.toMatchObject({ code: 'TARGET_USER_NOT_FOUND', status: 404 });

    // User without verified OTP/session fails closed
    await expect(
      bootstrapAdminOwner(UNVERIFIED_USER.phone, { database: db, clock: () => BASE_NOW }),
    ).rejects.toMatchObject({ code: 'USER_NOT_VERIFIED', status: 409 });

    // Verified owner succeeds
    const bootstrapped = await bootstrapAdminOwner(OWNER_USER.phone, { database: db, clock: () => BASE_NOW });
    expect(bootstrapped.userId).toBe(OWNER_USER.id);
    expect(bootstrapped.role).toBe('owner');
    expect(bootstrapped.maskedPhone).toBe('+7 *** ***-47-01');

    // Second owner attempt fails closed
    await expect(
      bootstrapAdminOwner(SUPER_USER.phone, { database: db, clock: () => BASE_NOW }),
    ).rejects.toMatchObject({ code: 'OWNER_ALREADY_EXISTS', status: 409 });

    const session = await resolveAdminSession(OWNER_USER.token, { database: db, clock: () => BASE_NOW, env: {} });
    expect(session?.role).toBe('owner');
    expect(session?.source).toBe('db');
    expect(session?.stepUpFresh).toBe(true);
  });

  it('enforces step-up freshness, grants & revokes SUPERUSER immediately, blocks SUPERUSER privilege escalation & manual OTP targeting admins', async () => {
    // Stale step-up (>10 min) fails closed with STEP_UP_REQUIRED
    const staleNow = new Date(BASE_NOW.getTime() + 601_000);
    const staleOwner = await resolveAdminSession(OWNER_USER.token, { database: db, clock: () => staleNow, env: {} });
    expect(staleOwner?.stepUpFresh).toBe(false);
    await expect(
      grantSuperuser(staleOwner!, { phone: SUPER_USER.phone }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED', status: 403 });

    // Refresh step_up_verified_at restores freshness
    await pool.query('UPDATE auth_sessions SET step_up_verified_at = $1 WHERE id = $2', [staleNow, OWNER_USER.sessionId]);
    const freshOwner = await resolveAdminSession(OWNER_USER.token, { database: db, clock: () => staleNow, env: {} });
    expect(freshOwner?.stepUpFresh).toBe(true);

    // Unknown phone target fails closed
    await expect(
      grantSuperuser(freshOwner!, { phone: '+77000994798' }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'TARGET_USER_NOT_FOUND', status: 404 });

    // Unverified synthetic user row (zero OTP challenge & zero session) fails closed with 409 TARGET_NOT_VERIFIED
    await expect(
      grantSuperuser(freshOwner!, { phone: UNVERIFIED_USER.phone }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'TARGET_NOT_VERIFIED', status: 409 });

    // OWNER cannot modify/overwrite OWNER via grantSuperuser AND denied_privilege_change persists in DB
    await expect(
      grantSuperuser(freshOwner!, { phone: OWNER_USER.phone }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'CANNOT_MODIFY_OWNER', status: 409 });
    const deniedGrantAudit = await pool.query<{ c: number }>(
      "SELECT count(*)::int AS c FROM admin_role_audit_log WHERE action = 'denied_privilege_change' AND target_user_id = $1 AND reason = 'cannot_modify_owner'",
      [OWNER_USER.id],
    );
    expect(deniedGrantAudit.rows[0]?.c).toBe(1);

    // OWNER cannot revoke OWNER via API AND denied_privilege_change persists in DB
    await expect(
      revokeSuperuser(freshOwner!, { userId: OWNER_USER.id }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'CANNOT_MODIFY_OWNER', status: 409 });
    const deniedRevokeAudit = await pool.query<{ c: number }>(
      "SELECT count(*)::int AS c FROM admin_role_audit_log WHERE action = 'denied_privilege_change' AND target_user_id = $1 AND reason = 'cannot_revoke_owner'",
      [OWNER_USER.id],
    );
    expect(deniedRevokeAudit.rows[0]?.c).toBe(1);

    // OWNER grants SUPERUSER
    const granted = await grantSuperuser(
      freshOwner!,
      { phone: SUPER_USER.phone, reason: 'QA moderator' },
      { database: db, clock: () => staleNow },
    );
    expect(granted.role).toBe('superuser');
    expect(granted.active).toBe(true);

    const superSession = await resolveAdminSession(SUPER_USER.token, { database: db, clock: () => staleNow, env: {} });
    expect(superSession?.role).toBe('superuser');
    expect(superSession?.source).toBe('db');

    // SUPERUSER strictly gets 403 FORBIDDEN on listing roles, granting, or revoking + writes denied_privilege_change audit
    await expect(
      listAdminRolesAndAudit(superSession!, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    await expect(
      grantSuperuser(superSession!, { phone: ORDINARY_USER.phone }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    await expect(
      revokeSuperuser(superSession!, { userId: OWNER_USER.id }, { database: db, clock: () => staleNow }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Manual OTP reveal MUST reject targeting active DB OWNER or SUPERUSER
    await expect(
      revealOperatorManualOtp(
        { operatorUserId: SUPER_USER.id, phone: OWNER_USER.phone, reason: 'Attempt' },
        { database: db, clock: () => staleNow, env: {} },
      ),
    ).rejects.toMatchObject({ code: 'OPERATOR_TARGET_FORBIDDEN', status: 403 });

    // Legacy OPERATOR_PHONES maps strictly to superuser (never owner), disabled by ADMIN_RBAC_STRICT=1, overridden by DB revocation
    const legacySession = await resolveAdminSession(LEGACY_USER.token, {
      database: db,
      clock: () => staleNow,
      env: { OPERATOR_PHONES: LEGACY_USER.phone },
    });
    expect(legacySession?.role).toBe('superuser');
    expect(legacySession?.source).toBe('legacy_env');

    const strictBlocked = await resolveAdminSession(LEGACY_USER.token, {
      database: db,
      clock: () => staleNow,
      env: { OPERATOR_PHONES: LEGACY_USER.phone, ADMIN_RBAC_STRICT: '1' },
    });
    expect(strictBlocked).toBeNull();

    // Under ADMIN_RBAC_STRICT=1, DB-bootstrapped OWNER and DB-granted SUPERUSER remain authorized
    const strictOwner = await resolveAdminSession(OWNER_USER.token, {
      database: db,
      clock: () => staleNow,
      env: { OPERATOR_PHONES: LEGACY_USER.phone, ADMIN_RBAC_STRICT: '1' },
    });
    expect(strictOwner?.role).toBe('owner');
    expect(strictOwner?.source).toBe('db');

    const strictSuper = await resolveAdminSession(SUPER_USER.token, {
      database: db,
      clock: () => staleNow,
      env: { OPERATOR_PHONES: LEGACY_USER.phone, ADMIN_RBAC_STRICT: '1' },
    });
    expect(strictSuper?.role).toBe('superuser');
    expect(strictSuper?.source).toBe('db');

    // Revoking legacy user in DB immediately overrides OPERATOR_PHONES
    await revokeSuperuser(freshOwner!, { phone: LEGACY_USER.phone, reason: 'Offboarded' }, { database: db, clock: () => staleNow });
    const legacyAfterRevoke = await resolveAdminSession(LEGACY_USER.token, {
      database: db,
      clock: () => staleNow,
      env: { OPERATOR_PHONES: LEGACY_USER.phone },
    });
    expect(legacyAfterRevoke).toBeNull();

    // Revoking SUPERUSER immediately denies both admin session AND TEST MODE on next request
    await setAdminTestMode(superSession!, true, { database: db, clock: () => staleNow });
    const tmBefore = await resolveAdminTestModeFromTokens(SUPER_USER.token, '1', { database: db, clock: () => staleNow, env: {} });
    expect(tmBefore.active).toBe(true);

    await revokeSuperuser(freshOwner!, { userId: SUPER_USER.id, reason: 'Shift ended' }, { database: db, clock: () => staleNow });
    const superAfterRevoke = await resolveAdminSession(SUPER_USER.token, { database: db, clock: () => staleNow, env: {} });
    expect(superAfterRevoke).toBeNull();
    const tmAfter = await resolveAdminTestModeFromTokens(SUPER_USER.token, '1', { database: db, clock: () => staleNow, env: {} });
    expect(tmAfter.active).toBe(false);

    // Audit log contains bootstrap_owner, grant_superuser, revoke_superuser, denied_privilege_change, test_mode_enable
    const rolesAndAudit = await listAdminRolesAndAudit(freshOwner!, { database: db, clock: () => staleNow });
    const actions = new Set(rolesAndAudit.audit.map((a) => a.action));
    expect(actions.has('bootstrap_owner')).toBe(true);
    expect(actions.has('grant_superuser')).toBe(true);
    expect(actions.has('revoke_superuser')).toBe(true);
    expect(actions.has('denied_privilege_change')).toBe(true);
    expect(actions.has('test_mode_enable')).toBe(true);
    // Unmasked phones never appear in audit or role views
    const serialized = JSON.stringify(rolesAndAudit);
    for (const phone of ALL_PHONES) {
      expect(serialized).not.toContain(phone);
    }
  });
});

describe('Isolated TEST MODE & Exact 20 Synthetic Food Product Cards (21 Offer Rows)', () => {
  it('applies exact 20 distinct synthetic food product cards (21 offers) idempotently, isolates EVERY read/write/photo/push/analytics path, and rolls back with zero remnants', async () => {
    const dryRun = dryRunTestProductsSeed(BATCH_ID);
    expect(dryRun.valid).toBe(true);
    expect(dryRun.stats.cards).toBe(EXACT_SYNTHETIC_CARD_COUNT);
    expect(dryRun.stats.offers).toBe(EXACT_SYNTHETIC_OFFER_COUNT);

    const applied = await applyTestProductsSeed({
      batchId: BATCH_ID,
      database: db,
      photoStorageDir: photoTempDir,
      createdByUserId: OWNER_USER.id,
      now: BASE_NOW,
    });
    expect(applied.status).toBe('applied');
    expect(applied.cardsCount).toBe(20);
    expect(applied.offersCount).toBe(21);
    expect(applied.sellersCount).toBe(4);
    expect(applied.locationsCount).toBe(6);
    expect(applied.photosCount).toBeGreaterThan(10);

    // Idempotent repeat returns already_exists with exact 20 cards / 21 offers
    const repeat = await applyTestProductsSeed({
      batchId: BATCH_ID,
      database: db,
      photoStorageDir: photoTempDir,
      now: BASE_NOW,
    });
    expect(repeat.status).toBe('already_exists');
    expect(repeat.cardsCount).toBe(20);
    expect(repeat.offersCount).toBe(21);

    const milkOfferId = deterministicUuid(BATCH_ID, 'offer:offer-01-milk');
    const milkCardId = deterministicUuid(BATCH_ID, 'card:card-01-milk');
    const milkPhotoId = deterministicUuid(BATCH_ID, 'photo:offer-01-milk:0');
    const dairySellerId = deterministicUuid(BATCH_ID, 'seller:seller-dairy-single');
    const dairyLocationId = deterministicUuid(BATCH_ID, 'location:loc-dairy-shop');
    const homeOfferId = deterministicUuid(BATCH_ID, 'offer:offer-18-samsa-home');
    const inactiveOfferId = deterministicUuid(BATCH_ID, 'offer:offer-19-bread-inactive');
    const removedOfferId = deterministicUuid(BATCH_ID, 'offer:offer-20-spices-removed');
    const readOpts = { clock: () => BASE_NOW, validityPeriodHours: 168 };

    // 1. Default buyer surfaces see ZERO test offers
    const prodSearch = await searchOffers('тест', db, readOpts);
    expect(prodSearch.offers.some((o) => applied.offerIds.includes(o.id))).toBe(false);

    const prodNearby = await findNearbyOffers(ALMATY_CENTER, db, readOpts);
    expect(prodNearby.offers.some((o) => applied.offerIds.includes(o.id))).toBe(false);

    expect(await getBuyerOffer(milkOfferId, { database: db, ...readOpts })).toBeNull();
    expect(await getBuyerPointStorefront(dairyLocationId, { database: db, ...readOpts })).toBeNull();
    expect(await getBuyerSellerPoints(dairySellerId, { database: db, ...readOpts })).toBeNull();
    expect(await resolveBuyerOfferRoute(milkOfferId, { database: db, ...readOpts })).toBeNull();

    // 2. TEST MODE active sees active non-removed test offers (and still hides inactive & operator-removed!)
    const testSearch = await searchOffers('тест', db, { ...readOpts, includeTestMode: true });
    expect(testSearch.offers.some((o) => o.id === milkOfferId)).toBe(true);
    expect(testSearch.offers.some((o) => o.id === homeOfferId)).toBe(true);
    expect(testSearch.offers.some((o) => o.id === inactiveOfferId)).toBe(false);
    expect(testSearch.offers.some((o) => o.id === removedOfferId)).toBe(false);

    const testNearby = await findNearbyOffers(ALMATY_CENTER, db, { ...readOpts, includeTestMode: true });
    expect(testNearby.offers.some((o) => o.id === milkOfferId)).toBe(true);
    // Private home point has NO coords -> never appears in Nearby!
    expect(testNearby.offers.some((o) => o.id === homeOfferId)).toBe(false);

    const testOfferPage = await getBuyerOffer(milkOfferId, { database: db, ...readOpts, includeTestMode: true });
    expect(testOfferPage?.product.name).toContain('тест');
    expect(testOfferPage?.photos.length).toBe(2);

    const testPoint = await getBuyerPointStorefront(dairyLocationId, { database: db, ...readOpts, includeTestMode: true });
    expect(testPoint?.offers.length).toBeGreaterThanOrEqual(2);

    const testSeller = await getBuyerSellerPoints(dairySellerId, { database: db, ...readOpts, includeTestMode: true });
    expect(testSeller?.points.length).toBe(1);

    const testRoute = await resolveBuyerOfferRoute(milkOfferId, { database: db, ...readOpts, includeTestMode: true });
    expect(testRoute).not.toBeNull();

    // 3. Photos strictly isolated from PUBLIC_PHOTO_DIR and non-test-mode viewers
    const publicPhotos = await listPublicPhotoIds(db);
    expect(publicPhotos.includes(milkPhotoId)).toBe(false);

    const photoAccess = await findPhotoAccess(db, milkPhotoId);
    expect(photoAccess?.publicViaActiveOffer).toBe(false);
    expect(photoAccess?.isTestPhoto).toBe(true);

    const storage = createDiskPhotoStorage(photoTempDir);
    // Anonymous -> 404
    expect((await readPhoto(milkPhotoId, 'display', null, { database: db, storage })).status).toBe('not_found');
    // Ordinary user -> 404
    expect((await readPhoto(milkPhotoId, 'display', ORDINARY_USER.id, { database: db, storage })).status).toBe('not_found');
    // Admin with TEST MODE OFF -> 404
    expect(
      (await readPhoto(milkPhotoId, 'display', OWNER_USER.id, {
        database: db,
        storage,
        viewerIsOperator: true,
        viewerTestModeActive: false,
      })).status,
    ).toBe('not_found');
    // Admin with TEST MODE ON -> 200 private ('owner')
    const okPhoto = await readPhoto(milkPhotoId, 'display', OWNER_USER.id, {
      database: db,
      storage,
      viewerIsOperator: true,
      viewerTestModeActive: true,
    });
    expect(okPhoto.status).toBe('ok');
    if (okPhoto.status === 'ok') {
      expect(okPhoto.visibility).toBe('owner');
      expect(okPhoto.data.byteLength).toBeGreaterThan(100);
    }

    // 4. Search examples & typo vocabulary exclude test offers
    const examples = await listLiveSearchExamples({ database: db, ...readOpts, limit: 5 });
    expect(examples.some((ex) => /\sтест$/u.test(ex.label))).toBe(false);

    typoVocabularyFor(db).reset();
    const vocab = await typoVocabularyFor(db).get();
    expect(vocab?.known.has('калиброванный')).toBe(false);

    // 5. Non-test writes / reminders / reports / favourites / translation / archive purge strictly exclude test offers
    const actionRes = await recordBuyerActionEvent(
      milkOfferId,
      { action: 'route', surface: 'offer' },
      { database: db, now: () => BASE_NOW },
    );
    expect(actionRes).toBe('not_found');

    await expect(
      putFavourite(ORDINARY_USER.id, milkOfferId, dairyLocationId, { database: db, clock: () => BASE_NOW }),
    ).rejects.toBeInstanceOf(FavouriteUnavailable);

    await expect(
      loadReportContext(milkOfferId, 'ru', { database: db, clock: () => BASE_NOW }),
    ).rejects.toBeInstanceOf(ReportError);

    await expect(
      submitReport(
        ORDINARY_USER.id,
        {
          submissionId: '47000000-0000-4000-8000-000000000901',
          offerId: milkOfferId,
          version: 'v1',
          locale: 'ru',
          reason: 'price_mismatch',
          text: 'test',
          photoId: null,
        },
        { database: db, clock: () => BASE_NOW },
      ),
    ).rejects.toBeInstanceOf(ReportError);

    await expect(
      submitVisitOutcome(
        { kind: 'user', userId: ORDINARY_USER.id },
        milkOfferId,
        {
          submissionId: '47000000-0000-4000-8000-000000000902',
          outcome: 'matched',
          version: 'v1',
          locale: 'ru',
          hasVisitSignal: false,
        },
        { database: db, clock: () => BASE_NOW },
      ),
    ).rejects.toBeInstanceOf(VisitOutcomeError);

    expect(await findSellerOwnerUserId(db, dairySellerId)).toBeNull();
    const dueOffers = await findDueOffers(db, { now: new Date(BASE_NOW.getTime() + 90 * 3600_000), momentHours: 48, untilHours: 168 });
    expect(dueOffers.some((d) => applied.offerIds.includes(d.offerId))).toBe(false);

    const untranslated = await findUntranslatedSellerComments(db, 200);
    expect(untranslated.some((c) => applied.offerIds.includes(c.offerId))).toBe(false);

    const expiredArchive = await findExpiredArchivedCards(
      db,
      new Date(BASE_NOW.getTime() + 2000 * 3600_000),
      { archiveHours: 168, retentionHours: 720 },
    );
    expect(expiredArchive.some((c) => c.cardId === milkCardId)).toBe(false);

    // 6. Operator moderation feed/cards exclude test cards when TEST MODE off, include when TEST MODE on, and send 0 pushes
    const prodOpFeed = await loadOperatorFeed(OWNER_USER.id, { tab: 'all', offset: 0 }, { database: db, includeTestMode: false });
    expect(prodOpFeed.rows.some((r) => r.cardId === milkCardId)).toBe(false);
    await expect(loadOperatorCard(milkCardId, { database: db, includeTestMode: false })).rejects.toBeInstanceOf(OperatorCardNotFoundError);

    const testOpFeed = await loadOperatorFeed(OWNER_USER.id, { tab: 'all', offset: 0 }, { database: db, includeTestMode: true });
    const testRow = testOpFeed.rows.find((r) => r.cardId === milkCardId);
    expect(testRow?.isTestCard).toBe(true);

    let pushSent = 0;
    const removedCard = await removeCard(
      OWNER_USER.id,
      milkCardId,
      { reason: 'other', comment: 'Test check' },
      {
        database: db,
        includeTestMode: true,
        pushSender: async () => {
          pushSent += 1;
          return 'ok';
        },
      },
    );
    expect(removedCard.removal).not.toBeNull();
    expect(pushSent).toBe(0);

    const restoredCard = await restoreCard(OWNER_USER.id, milkCardId, { database: db, includeTestMode: true });
    expect(restoredCard.removal).toBeNull();

    // 7. Rollback removes ALL DB rows and ALL disk files cleanly with zero remnants
    const sampleFilePath = path.join(photoTempDir, milkPhotoId.slice(0, 2), `${milkPhotoId}.display.webp`);
    expect(existsSync(sampleFilePath)).toBe(true);

    const rolledBack = await rollbackTestProductsSeed({
      batchId: BATCH_ID,
      database: db,
      photoStorageDir: photoTempDir,
    });
    expect(rolledBack.status).toBe('rolled_back');
    expect(rolledBack.deletedCards).toBe(20);
    expect(rolledBack.deletedOffers).toBe(21);
    expect(rolledBack.deletedSellers).toBe(4);
    expect(rolledBack.deletedLocations).toBe(6);
    expect(rolledBack.deletedPhotos).toBe(applied.photosCount);
    expect(rolledBack.deletedPhotoFiles).toBe(applied.photosCount * 2);
    expect(existsSync(sampleFilePath)).toBe(false);

    const remnantOffers = await pool.query('SELECT count(*)::int AS c FROM offers WHERE test_batch_id = $1', [BATCH_ID]);
    const remnantPhotos = await pool.query('SELECT count(*)::int AS c FROM photos WHERE test_batch_id = $1', [BATCH_ID]);
    const remnantBatches = await pool.query('SELECT count(*)::int AS c FROM test_seed_batches WHERE batch_id = $1', [BATCH_ID]);
    expect(remnantOffers.rows[0]?.c).toBe(0);
    expect(remnantPhotos.rows[0]?.c).toBe(0);
    expect(remnantBatches.rows[0]?.c).toBe(0);
  }, 30_000);
});
