import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { withMigrationTestDatabase } from './migration-test-database';

// visit-outcome 0034: existing logged-in reports (open and closed) keep every value, satisfy the new actor/reason/photo
// constraints and stay immutable; the new guest-only rules apply to rows written after the upgrade.

const ID = (suffix: string) => `a3400000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const VERSION = 'a'.repeat(64);
const HASH = 'b'.repeat(64);

it('0034 upgrades existing offer_reports without changing them and enforces the guest rules afterwards', async () => {
  await withMigrationTestDatabase({ name: 'kaida_visit_outcome_upgrade_test' }, async (pool) => {
    const journal = JSON.parse(await readFile('drizzle/migrations/meta/_journal.json', 'utf8')) as { entries: { idx: number; tag: string }[] };
    async function apply(tag: string) {
      for (const statement of (await readFile(`drizzle/migrations/${tag}.sql`, 'utf8')).split('--> statement-breakpoint')) {
        if (statement.trim()) await pool.query(statement);
      }
    }
    expect(journal.entries.find((entry) => entry.idx === 34)!.tag).toBe('0034_visit_outcomes');
    for (const entry of journal.entries.filter((item) => item.idx < 34)) await apply(entry.tag);

    // Existing data: one open and one closed report from a logged-in buyer, under the pre-0034 4-reason set.
    await pool.query("INSERT INTO users(id,phone_e164,created_at) VALUES ($1,'+77000340001',now()),($2,'+77000340002',now())", [ID('1'), ID('2')]);
    await pool.query("INSERT INTO sellers(id,owner_user_id,display_name) VALUES ($1,$2,'Migration seller')", [ID('3'), ID('1')]);
    await pool.query("INSERT INTO locations(id,seller_id,name,address_text,type) VALUES ($1,$2,'Point','Address','shop')", [ID('4'), ID('3')]);
    await pool.query("INSERT INTO offers(id,seller_id,location_id,status,last_confirmed_at,title,title_search,card_id,price_amount,price_currency,price_unit_code) VALUES ($1,$2,$3,'active',now(),'Offer','offer',$4,1000,'KZT','kg')", [ID('5'), ID('3'), ID('4'), ID('6')]);
    await pool.query("INSERT INTO offer_reports(id,reporter_user_id,offer_id,card_id,card_version,reason,buyer_text,evidence) VALUES ($1,$2,$3,$4,$5,'price_mismatch','Цена другая','{}'::jsonb)", [ID('7'), ID('2'), ID('5'), ID('6'), VERSION]);
    await pool.query("INSERT INTO offer_reports(id,reporter_user_id,offer_id,card_id,card_version,reason,evidence,closed_at,closed_by_user_id,disposition,rationale,decision_digest) VALUES ($1,$2,$3,$4,$5,'description_wrong','{}'::jsonb,now(),$6,'no_action','Проверено',$7)", [ID('8'), ID('2'), ID('5'), ID('6'), 'c'.repeat(64), ID('1'), 'd'.repeat(64)]);

    const snapshot = async () => (await pool.query("SELECT to_jsonb(t) - 'anonymous_key_hash' AS value FROM offer_reports t ORDER BY id")).rows;
    const before = await snapshot();
    await apply('0034_visit_outcomes');
    expect(await snapshot()).toEqual(before);
    expect((await pool.query('SELECT count(*)::int AS n FROM offer_reports WHERE anonymous_key_hash IS NULL AND reporter_user_id IS NOT NULL')).rows[0].n).toBe(2);

    // Existing rows stay immutable under the replaced trigger function.
    await expect(pool.query("UPDATE offer_reports SET anonymous_key_hash=$1 WHERE id=$2", [HASH, ID('7')])).rejects.toThrow(/immutable/);
    await expect(pool.query("UPDATE offer_reports SET rationale='x' WHERE id=$1", [ID('8')])).rejects.toThrow(/immutable/);

    // New rows: a guest report is allowed only with a valid hash and without a user; new reasons and no-photo mismatch are accepted.
    const insert = (id: string, user: string | null, hash: string | null, reason: string) => pool.query(
      "INSERT INTO offer_reports(id,reporter_user_id,anonymous_key_hash,offer_id,card_id,card_version,reason,evidence) VALUES ($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb)",
      [id, user, hash, ID('5'), ID('6'), 'e'.repeat(64), reason],
    );
    await expect(insert(ID('9'), null, null, 'other')).rejects.toThrow(/offer_reports_actor/);
    await expect(insert(ID('a'), ID('2'), HASH, 'other')).rejects.toThrow(/offer_reports_actor/);
    await expect(insert(ID('b'), null, 'not-a-hash', 'other')).rejects.toThrow(/offer_reports_actor/);
    await expect(insert(ID('c'), null, HASH, 'unknown')).rejects.toThrow(/offer_reports_reason/);
    await insert(ID('d'), null, HASH, 'photo_mismatch');
    await expect(insert(ID('e'), null, HASH, 'out_of_stock')).rejects.toThrow(/offer_reports_anon_card_version_key/);
    expect((await pool.query('SELECT count(*)::int AS n FROM offer_reports')).rows[0].n).toBe(3);
  });
}, 120_000);
