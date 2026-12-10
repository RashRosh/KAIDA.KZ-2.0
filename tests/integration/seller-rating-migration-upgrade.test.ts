import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// seller-rating 2a: additive migration on existing visit_outcomes, offer_reports and buyer_action_events rows.
const MIGRATIONS = join(process.cwd(), 'drizzle/migrations');
const TAG = '0036_seller_rating';

async function createPreMigrationFolder() {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  expect(journal.entries.find((entry) => entry.idx === 36)!.tag).toBe(TAG);
  const before = journal.entries.filter((entry) => entry.idx < 36);
  const folder = await mkdtemp(join(tmpdir(), 'kaida-seller-rating-pre-'));
  await mkdir(join(folder, 'meta'));
  for (const entry of before) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: before }, null, 2));
  return folder;
}

const ids = {
  owner: 'c9360000-0000-4000-8000-000000000001',
  buyer: 'c9360000-0000-4000-8000-000000000002',
  operator: 'c9360000-0000-4000-8000-000000000003',
  seller: 'c9360000-0000-4000-8000-000000000011',
  location: 'c9360000-0000-4000-8000-000000000021',
  offer: 'c9360000-0000-4000-8000-000000000031',
  card: 'c9360000-0000-4000-8000-000000000041',
  report: 'c9360000-0000-4000-8000-000000000051',
  outcome: 'c9360000-0000-4000-8000-000000000061',
};
const hex = (c: string) => c.repeat(64);

describe('seller rating migration upgrade path on PostgreSQL 18', () => {
  it('keeps existing rows, defaults new columns, and enforces the new constraints', async () => {
    await withMigrationTestDatabase({ name: 'kaida_seller_rating_upgrade_test' }, async (pool, rawDb) => {
      const folder = await createPreMigrationFolder();
      try {
        await migrate(rawDb, { migrationsFolder: folder });
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      await pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,now()),($3,$4,now()),($5,$6,now())',
        [ids.owner, '+77000936001', ids.buyer, '+77000936002', ids.operator, '+77000936003']);
      await pool.query('INSERT INTO sellers(id,display_name,owner_user_id) VALUES($1,$2,$3)', [ids.seller, 'Продавец', ids.owner]);
      await pool.query("INSERT INTO locations(id,seller_id,name,type,address_text) VALUES($1,$2,'Точка','shop','ул. 1')", [ids.location, ids.seller]);
      await pool.query(`INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code)
        VALUES($1,$2,$3,'active',now(),'Offer','offer',$4,1000,'KZT','kg')`, [ids.offer, ids.seller, ids.location, ids.card]);
      await pool.query(`INSERT INTO offer_reports(id,reporter_user_id,offer_id,card_id,card_version,reason,evidence)
        VALUES($1,$2,$3,$4,$5,'out_of_stock','{}'::jsonb)`, [ids.report, ids.buyer, ids.offer, ids.card, hex('a')]);
      await pool.query(`INSERT INTO visit_outcomes(id,offer_id,card_id,location_id,seller_id,card_version,outcome,reason,reporter_user_id,visitor_key_hash,is_verified,has_visit_signal,report_id)
        VALUES($1,$2,$3,$4,$5,$6,'problem','out_of_stock',$7,$8,true,true,$9)`, [ids.outcome, ids.offer, ids.card, ids.location, ids.seller, hex('a'), ids.buyer, hex('b'), ids.report]);
      await pool.query(`INSERT INTO buyer_action_events(occurred_at,offer_id,location_id,seller_id,action,channel,surface,origin)
        VALUES(now(),$1,$2,$3,'route',NULL,'offer','dev')`, [ids.offer, ids.location, ids.seller]);

      await migrate(rawDb, { migrationsFolder: './drizzle/migrations' });

      const outcome = (await pool.query('SELECT has_visit_signal, server_visit_signal, rating_hold_flag_id, report_id FROM visit_outcomes WHERE id=$1', [ids.outcome])).rows[0];
      expect(outcome).toEqual({ has_visit_signal: true, server_visit_signal: false, rating_hold_flag_id: null, report_id: ids.report });
      expect((await pool.query('SELECT visitor_key_hash FROM buyer_action_events WHERE offer_id=$1', [ids.offer])).rows).toEqual([{ visitor_key_hash: null }]);
      expect((await pool.query('SELECT reason, closed_at FROM offer_reports WHERE id=$1', [ids.report])).rows[0]).toEqual({ reason: 'out_of_stock', closed_at: null });

      // Visitor key format.
      await expect(pool.query(`INSERT INTO buyer_action_events(occurred_at,offer_id,location_id,seller_id,action,channel,surface,origin,visitor_key_hash)
        VALUES(now(),$1,$2,$3,'route',NULL,'offer','dev','nothex')`, [ids.offer, ids.location, ids.seller])).rejects.toThrow(/buyer_action_events_visitor_hash/);

      // Seller reply: allowed values, comment length, immutability.
      await expect(pool.query("INSERT INTO offer_report_seller_replies(report_id,seller_id,reply) VALUES($1,$2,'maybe')", [ids.report, ids.seller])).rejects.toThrow(/offer_report_seller_replies_reply/);
      await expect(pool.query("INSERT INTO offer_report_seller_replies(report_id,seller_id,reply,comment) VALUES($1,$2,'fixed',$3)", [ids.report, ids.seller, 'я'.repeat(301)])).rejects.toThrow(/offer_report_seller_replies_comment/);
      await pool.query("INSERT INTO offer_report_seller_replies(report_id,seller_id,reply) VALUES($1,$2,'disagree')", [ids.report, ids.seller]);
      await expect(pool.query("UPDATE offer_report_seller_replies SET reply='fixed' WHERE report_id=$1", [ids.report])).rejects.toThrow(/immutable/);

      // Flags: one open per seller and kind; resolution shape.
      await pool.query("INSERT INTO seller_rating_flags(seller_id,kind) VALUES($1,'burst')", [ids.seller]);
      await expect(pool.query("INSERT INTO seller_rating_flags(seller_id,kind) VALUES($1,'burst')", [ids.seller])).rejects.toThrow(/seller_rating_flags_one_open/);
      await expect(pool.query("INSERT INTO seller_rating_flags(seller_id,kind) VALUES($1,'other')", [ids.seller])).rejects.toThrow(/seller_rating_flags_kind/);
      await expect(pool.query("UPDATE seller_rating_flags SET resolved_at=now(), resolved_by_user_id=$2, resolution='exclude' WHERE seller_id=$1", [ids.seller, ids.operator])).rejects.toThrow(/seller_rating_flags_resolution/);
      await expect(pool.query("UPDATE seller_rating_flags SET resolved_at=now(), resolved_by_user_id=$2, resolution='reviewed' WHERE seller_id=$1", [ids.seller, ids.operator])).rejects.toThrow(/seller_rating_flags_resolution/);
      await pool.query("UPDATE seller_rating_flags SET resolved_at=now(), resolved_by_user_id=$2, resolution='count' WHERE seller_id=$1", [ids.seller, ids.operator]);

      // Exclusions need a reason and are immutable.
      await expect(pool.query("INSERT INTO visit_outcome_rating_exclusions(outcome_id,operator_user_id,rationale) VALUES($1,$2,'  ')", [ids.outcome, ids.operator])).rejects.toThrow(/visit_outcome_rating_exclusions_rationale/);
      await pool.query("INSERT INTO visit_outcome_rating_exclusions(outcome_id,operator_user_id,rationale) VALUES($1,$2,'Причина')", [ids.outcome, ids.operator]);
      await expect(pool.query("UPDATE visit_outcome_rating_exclusions SET rationale='Другая' WHERE outcome_id=$1", [ids.outcome])).rejects.toThrow(/immutable/);
    });
  });
});
