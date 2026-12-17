-- perf-photos (docs/slices/perf-photos/SLICE_CONTRACT.md): the database signals every change that can change which photos
-- are public, so the application re-syncs the derived public photo directory (PUBLIC_PHOTO_DIR) within seconds.
-- Notification only: no column, no index, no data row is created or changed. PostgreSQL delivers a NOTIFY to listeners
-- only after the transaction commits, and one transaction's identical notifications are folded into one.

CREATE OR REPLACE FUNCTION notify_public_photos_changed() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('kaida_public_photos', '');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- Offer visibility: status, the materialized operator removal (kept by the 0038 triggers) and the card it belongs to.
CREATE TRIGGER "offers_notify_public_photos" AFTER INSERT OR DELETE OR UPDATE OF "status", "is_operator_removed", "card_id"
  ON "offers" FOR EACH STATEMENT EXECUTE FUNCTION notify_public_photos_changed();
--> statement-breakpoint
CREATE TRIGGER "offers_truncate_notify_public_photos" AFTER TRUNCATE
  ON "offers" FOR EACH STATEMENT EXECUTE FUNCTION notify_public_photos_changed();
--> statement-breakpoint

-- Which photos an Offer shows: any change of offer_photos.
CREATE TRIGGER "offer_photos_notify_public_photos" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON "offer_photos" FOR EACH STATEMENT EXECUTE FUNCTION notify_public_photos_changed();
