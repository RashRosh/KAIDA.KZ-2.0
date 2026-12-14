import { Pool, type PoolClient } from 'pg';
import { getWordFormDictionary, type WordFormDictionary } from './word-forms';

// perf-search-geo: copies the (form, group) pairs of word-forms.v1.csv into word_form_groups and brings offers.search_groups
// in step with them. The CC BY-SA 3.0 data file stays a separate file read at runtime (PROVENANCE.md); no migration holds
// its rows. Idempotent: a second run changes no row. One transaction; concurrent runs and Offer writes wait for it.
export type WordFormSyncResult = {
  formsUpserted: number;
  formsDeleted: number;
  offersUpdated: number;
};

type Queryable = Pool | PoolClient;

async function syncIn(client: PoolClient, dictionary: WordFormDictionary): Promise<WordFormSyncResult> {
  const entries = dictionary.entries();
  const forms = entries.map(([form]) => form);
  const groups = entries.map(([, group]) => group);
  // Lock order = the order of an ordinary Offer write (offers, then word_form_groups through its trigger), so no deadlock.
  // EXCLUSIVE on offers conflicts with ROW SHARE (SELECT ... FOR UPDATE of Seller confirmation) and ROW EXCLUSIVE
  // (INSERT/UPDATE/DELETE): it waits until every such transaction commits and holds new ones until this transaction ends,
  // so no Offer can read the old lookup and commit after the refresh below, and no transaction that already locked an
  // Offer row can be waiting on this one (a weaker SHARE ROW EXCLUSIVE let such a transaction deadlock with the UPDATE).
  // Plain buyer SELECTs (ACCESS SHARE) are never blocked. EXCLUSIVE on word_form_groups serializes concurrent syncs.
  await client.query('LOCK TABLE offers IN EXCLUSIVE MODE');
  await client.query('LOCK TABLE word_form_groups IN EXCLUSIVE MODE');
  const upserted = await client.query(
    `INSERT INTO word_form_groups (form, group_name)
     SELECT f, g FROM unnest($1::text[], $2::text[]) AS t(f, g)
     ON CONFLICT (form) DO UPDATE SET group_name = EXCLUDED.group_name
     WHERE word_form_groups.group_name IS DISTINCT FROM EXCLUDED.group_name`,
    [forms, groups],
  );
  const deleted = await client.query('DELETE FROM word_form_groups WHERE NOT (form = ANY($1::text[]))', [forms]);
  // Only rows whose groups differ are written, so a run over a synced database touches no Offer.
  const offers = await client.query(
    `UPDATE offers SET search_groups = offer_search_groups(title_search)
     WHERE search_groups IS DISTINCT FROM offer_search_groups(title_search)`,
  );
  return { formsUpserted: upserted.rowCount ?? 0, formsDeleted: deleted.rowCount ?? 0, offersUpdated: offers.rowCount ?? 0 };
}

export async function syncWordFormGroups(
  target: Queryable,
  dictionary: WordFormDictionary = getWordFormDictionary(),
): Promise<WordFormSyncResult> {
  const client = target instanceof Pool ? await target.connect() : target;
  try {
    await client.query('BEGIN');
    try {
      const result = await syncIn(client, dictionary);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    if (target instanceof Pool) client.release();
  }
}
