import { pgTable, text } from 'drizzle-orm/pg-core';

// perf-search-geo (0038): the (form, group) pairs of word-forms.v1.csv for the indexed word-form match. The migration creates
// the table empty; rows come only from the runtime sync of the separately licensed data file (CC BY-SA 3.0, see
// ../word-forms/PROVENANCE.md), never from a migration.
export const wordFormGroups = pgTable('word_form_groups', {
  form: text('form').primaryKey(),
  groupName: text('group_name').notNull(),
});
