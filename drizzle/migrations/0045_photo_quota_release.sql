-- PH5 (pilot-archive-tg-photos-oom): logical release of unattached seller photos without touching PHOTO_STORAGE_DIR (R2 immutability).
ALTER TABLE "photos"
  ADD COLUMN IF NOT EXISTS "released_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "photos_owner_unreleased_created_idx"
  ON "photos" USING btree ("owner_user_id", "created_at")
  WHERE "released_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "photos_owner_created_idx"
  ON "photos" USING btree ("owner_user_id", "created_at");
