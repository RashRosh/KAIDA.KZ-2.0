import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { seedDatabase, seedIds } from '../../src/db/seed';
import { getWordFormDictionary } from '../../src/modules/search/word-forms/word-forms';
import { syncWordFormGroups } from '../../src/modules/search/word-forms/sync-word-form-groups';
import { connectTestDatabase } from './database';

async function prepare() {
  const { db, pool } = await connectTestDatabase();
  try {
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public');
    const clean = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    if (clean.rowCount !== 0) throw new Error('Test database is not clean');

    await migrate(db, { migrationsFolder: './drizzle/migrations' });
    await migrate(db, { migrationsFolder: './drizzle/migrations' });

    const seedNow = new Date();
    await seedDatabase(db, seedNow);
    await seedDatabase(db, seedNow);
    // perf-search-geo: the word-form lookup is runtime data from word-forms.v1.csv (never in a migration); a repeat is a no-op.
    await syncWordFormGroups(pool);
    const repeat = await syncWordFormGroups(pool);
    const wordForms = Number((await pool.query('SELECT count(*) FROM word_form_groups')).rows[0].count);
    if (wordForms !== getWordFormDictionary().formCount || repeat.formsUpserted + repeat.formsDeleted + repeat.offersUpdated !== 0) {
      throw new Error('Word-form sync must load every form of word-forms.v1.csv and be idempotent');
    }

    const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
    const expected = ['actuality_reminders_sent', 'address_directory_entries', 'address_directory_imports', 'admin_role_audit_log', 'admin_roles', 'auth_otp_challenges', 'auth_otp_sms_budget_counters', 'auth_otp_sms_dispatches', 'auth_otp_source_events', 'auth_otp_source_maintenance', 'auth_sessions', 'buyer_action_events', 'buyer_interests', 'buyer_offer_favourites', 'contact_verification_challenges', 'kb_package_install', 'locations', 'markets', 'offer_card_removals', 'offer_comment_translations', 'offer_drafts', 'offer_photos', 'offer_report_photos', 'offer_report_receipts', 'offer_report_seller_replies', 'offer_reports', 'offers', 'operator_catalog_audit', 'operator_catalog_dismissals', 'operator_feed_marks', 'operator_manual_otp_events', 'photos', 'pilot_seller_allowlist', 'product_aliases', 'product_categories', 'product_category_links', 'product_localized_names', 'products', 'push_subscriptions', 'search_events', 'seller_change_item_photos', 'seller_change_items', 'seller_change_sets', 'seller_rating_flags', 'seller_telegram_contacts', 'seller_text_submissions', 'seller_verified_phones', 'sellers', 'telegram_contact_link_tokens', 'telegram_otp_link_tokens', 'telegram_otp_links', 'test_seed_batches', 'users', 'visit_outcome_rating_exclusions', 'visit_outcome_receipts', 'visit_outcomes', 'word_form_groups'];
    if (JSON.stringify(tables.rows.map((row) => row.tablename)) !== JSON.stringify(expected)) {
      throw new Error('Current clean migration chain must contain exactly the expected application tables');
    }

    const users = await pool.query('SELECT count(*)::int AS count FROM users');
    if (users.rows[0]?.count !== 0) throw new Error('S6 seed must not create a User');

    const seller = (await pool.query('SELECT id, owner_user_id FROM sellers WHERE id=$1', [seedIds.seller])).rows[0];
    if (!seller || seller.owner_user_id !== null) throw new Error('S6 seed Seller must remain ownerless');

    const location = (await pool.query('SELECT id, seller_id, type FROM locations WHERE id=$1', [seedIds.location])).rows[0];
    if (!location || location.seller_id !== seedIds.seller || location.type !== 'pavilion') {
      throw new Error('S6 seed Location must still point to seed Seller and be pavilion');
    }

    const alias = (await pool.query('SELECT id, product_id, name FROM product_aliases WHERE id=$1', [seedIds.lambAlias])).rows[0];
    if (!alias || alias.product_id !== seedIds.lambProduct || alias.name !== 'мясо барана') {
      throw new Error('S6 seed must contain exactly the deterministic lamb acceptance alias');
    }

    const sellerCount = Number((await pool.query('SELECT count(*) FROM sellers WHERE id=$1', [seedIds.seller])).rows[0].count);
    const locationCount = Number((await pool.query('SELECT count(*) FROM locations WHERE id=$1', [seedIds.location])).rows[0].count);
    const offerCount = Number((await pool.query('SELECT count(*) FROM offers WHERE id IN ($1,$2)', [seedIds.lambOffer, seedIds.beefOffer])).rows[0].count);
    const aliasCount = Number((await pool.query('SELECT count(*) FROM product_aliases')).rows[0].count);
    const localizedNameCount = Number((await pool.query('SELECT count(*) FROM product_localized_names')).rows[0].count);
    const changeSetCount = Number((await pool.query('SELECT count(*) FROM seller_change_sets')).rows[0].count);
    const changeItemCount = Number((await pool.query('SELECT count(*) FROM seller_change_items')).rows[0].count);
    const interestCount = Number((await pool.query('SELECT count(*) FROM buyer_interests')).rows[0].count);
    if (sellerCount !== 1 || locationCount !== 1 || offerCount !== 2 || aliasCount !== 2 || localizedNameCount !== 4) {
      throw new Error('Catalog localization repeat seed must keep accepted fixtures deterministic');
    }
    if (changeSetCount !== 0 || changeItemCount !== 0) throw new Error('S6 seed must not create Seller Change Sets or Items');
    if (interestCount !== 0) throw new Error('S13 seed must not create Buyer Interests');

    console.log('PostgreSQL 18 kaida_test: current clean migration chain, repeat migration and deterministic repeat seed completed.');
  } finally {
    await pool.end();
  }
}

prepare().catch((error: unknown) => {
  console.error('Test database preparation failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
