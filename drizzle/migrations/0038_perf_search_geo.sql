-- perf-search-geo (docs/slices/perf-search-geo/SLICE_CONTRACT.md): indexed Search and geo-bounded Nearby without any change of
-- buyer results. Three derived Offer columns kept in step by triggers, the empty word-form lookup table and partial indexes.
-- CC BY-SA 3.0 boundary: this file holds NO dictionary row. word_form_groups is filled at runtime from
-- src/modules/search/word-forms/word-forms.v1.csv by `pnpm db:sync-word-forms` (run by `pnpm db:migrate` and the seed).

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint

CREATE TABLE "word_form_groups" (
  "form" text PRIMARY KEY NOT NULL,
  "group_name" text NOT NULL
);
--> statement-breakpoint

ALTER TABLE "offers"
  ADD COLUMN "cover_photo_id" uuid,
  ADD COLUMN "is_operator_removed" boolean NOT NULL DEFAULT false,
  ADD COLUMN "search_groups" text[] NOT NULL DEFAULT '{}'::text[];
--> statement-breakpoint

-- Backfill from the source tables (search_groups is filled by the runtime word-form sync, the lookup table is still empty).
UPDATE "offers" o SET "cover_photo_id" = op."photo_id"
FROM "offer_photos" op
WHERE op."offer_id" = o."id" AND op."position" = 0;
--> statement-breakpoint
UPDATE "offers" o SET "is_operator_removed" = true
WHERE EXISTS (
  SELECT 1 FROM "offer_card_removals" r
  WHERE r."card_id" = o."card_id" AND r."restored_at" IS NULL AND r."cleared_at" IS NULL
);
--> statement-breakpoint

-- The sorted distinct word-form groups of the words of one normalized title (letters and digits joined by single spaces).
CREATE OR REPLACE FUNCTION offer_search_groups(title_search text) RETURNS text[] AS $$
  SELECT COALESCE(
    (SELECT array_agg(DISTINCT w."group_name" COLLATE "C" ORDER BY w."group_name" COLLATE "C")
       FROM unnest(string_to_array($1, ' ')) AS tok(form)
       JOIN "word_form_groups" w ON w."form" = tok.form),
    '{}'::text[])
$$ LANGUAGE sql STABLE;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION offers_sync_search_groups() RETURNS trigger AS $$
BEGIN
  NEW."search_groups" := offer_search_groups(NEW."title_search");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "offers_sync_search_groups" BEFORE INSERT OR UPDATE OF "title_search" ON "offers"
  FOR EACH ROW EXECUTE FUNCTION offers_sync_search_groups();
--> statement-breakpoint

-- Concurrency (Read Committed): an Offer write and a removal write of the same card take the same per-card transaction
-- advisory lock, so whichever runs second waits for the first to commit and then reads its row; neither can commit an
-- Offer of a removed card with is_operator_removed = false. The Offer side only reads offer_card_removals.
CREATE OR REPLACE FUNCTION lock_card_removal_state(p_card_id uuid) RETURNS void AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('kaida:card-removal'), hashtext(p_card_id::text));
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION offers_sync_operator_removed_on_offer() RETURNS trigger AS $$
BEGIN
  PERFORM lock_card_removal_state(NEW."card_id");
  NEW."is_operator_removed" := EXISTS (
    SELECT 1 FROM "offer_card_removals" r
    WHERE r."card_id" = NEW."card_id" AND r."restored_at" IS NULL AND r."cleared_at" IS NULL
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "offers_sync_operator_removed_on_offer" BEFORE INSERT OR UPDATE OF "card_id" ON "offers"
  FOR EACH ROW EXECUTE FUNCTION offers_sync_operator_removed_on_offer();
--> statement-breakpoint

-- Recomputes the removal flag of every Offer of one card; rows already right are not touched.
CREATE OR REPLACE FUNCTION refresh_offers_operator_removed(p_card_id uuid) RETURNS void AS $$
DECLARE
  removed boolean := EXISTS (
    SELECT 1 FROM "offer_card_removals" r
    WHERE r."card_id" = p_card_id AND r."restored_at" IS NULL AND r."cleared_at" IS NULL
  );
BEGIN
  UPDATE "offers" o SET "is_operator_removed" = removed
  WHERE o."card_id" = p_card_id AND o."is_operator_removed" IS DISTINCT FROM removed;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sync_offers_operator_removed_from_removals() RETURNS trigger AS $$
BEGIN
  -- both cards of a card change are locked in one sorted order, so two such changes cannot deadlock
  IF TG_OP = 'UPDATE' AND NEW."card_id" IS DISTINCT FROM OLD."card_id" THEN
    PERFORM lock_card_removal_state(LEAST(OLD."card_id", NEW."card_id"));
    PERFORM lock_card_removal_state(GREATEST(OLD."card_id", NEW."card_id"));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM lock_card_removal_state(OLD."card_id");
  ELSE
    PERFORM lock_card_removal_state(NEW."card_id");
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM refresh_offers_operator_removed(OLD."card_id");
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW."card_id" IS DISTINCT FROM OLD."card_id") THEN
    PERFORM refresh_offers_operator_removed(NEW."card_id");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "sync_offers_operator_removed_from_removals" AFTER INSERT OR UPDATE OR DELETE ON "offer_card_removals"
  FOR EACH ROW EXECUTE FUNCTION sync_offers_operator_removed_from_removals();
--> statement-breakpoint

-- Recomputes the cover (photo at position 0) of one Offer; a row already right is not touched.
CREATE OR REPLACE FUNCTION refresh_offer_cover_photo(p_offer_id uuid) RETURNS void AS $$
DECLARE
  cover uuid := (SELECT op."photo_id" FROM "offer_photos" op WHERE op."offer_id" = p_offer_id AND op."position" = 0);
BEGIN
  UPDATE "offers" o SET "cover_photo_id" = cover
  WHERE o."id" = p_offer_id AND o."cover_photo_id" IS DISTINCT FROM cover;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sync_offers_cover_photo_from_offer_photos() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."position" = 0 THEN
    PERFORM refresh_offer_cover_photo(OLD."offer_id");
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."position" = 0
    AND NOT (TG_OP = 'UPDATE' AND OLD."position" = 0 AND OLD."offer_id" = NEW."offer_id") THEN
    PERFORM refresh_offer_cover_photo(NEW."offer_id");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "sync_offers_cover_photo_from_offer_photos" AFTER INSERT OR UPDATE OR DELETE ON "offer_photos"
  FOR EACH ROW EXECUTE FUNCTION sync_offers_cover_photo_from_offer_photos();
--> statement-breakpoint

CREATE INDEX "offers_product_visible_idx" ON "offers" ("product_id", "last_confirmed_at" DESC, "id")
  WHERE "status" = 'active' AND "is_operator_removed" = false AND "product_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "offers_location_visible_idx" ON "offers" ("location_id", "last_confirmed_at" DESC, "id")
  WHERE "status" = 'active' AND "is_operator_removed" = false;
--> statement-breakpoint
CREATE INDEX "offers_seller_visible_idx" ON "offers" ("seller_id", "location_id")
  WHERE "status" = 'active' AND "is_operator_removed" = false;
--> statement-breakpoint
CREATE INDEX "offers_visible_confirmed_idx" ON "offers" ("last_confirmed_at" DESC, "id")
  WHERE "status" = 'active' AND "is_operator_removed" = false;
--> statement-breakpoint
-- GIN without the pending list (fastupdate = off): a lookup never scans unmerged entries, so Search latency does not
-- depend on when autovacuum last ran; Offer writes are rare next to reads.
CREATE INDEX "offers_title_search_trgm_idx" ON "offers" USING gin ((' ' || "title_search") gin_trgm_ops) WITH (fastupdate = off)
  WHERE "status" = 'active' AND "is_operator_removed" = false;
--> statement-breakpoint
CREATE INDEX "offers_search_groups_gin_idx" ON "offers" USING gin ("search_groups") WITH (fastupdate = off)
  WHERE "status" = 'active' AND "is_operator_removed" = false;
--> statement-breakpoint
CREATE INDEX "locations_lat_lng_idx" ON "locations" ("latitude", "longitude")
  WHERE "latitude" IS NOT NULL AND "longitude" IS NOT NULL;
