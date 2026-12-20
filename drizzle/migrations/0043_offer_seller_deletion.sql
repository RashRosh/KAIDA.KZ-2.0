-- seller-archive (docs/slices/seller-archive/SLICE_CONTRACT.md §5, D-1 = A): soft deletion of an archived card's Offers by
-- the Seller («Удалить») or by the 30-day archive expiry (pnpm offers:archive-purge). A deleted Offer is switched off
-- (status = 'inactive'), so every buyer surface and the derived public photo directory (0039 triggers) drop it through the
-- existing predicates; Seller paths exclude deleted_at IS NOT NULL. Photos, offer_photos, the files in PHOTO_STORAGE_DIR,
-- reports and audit rows are never deleted (R2 unchanged).
-- Additive migration: no existing row, index or constraint is modified; every existing Offer keeps deleted_at = NULL.

ALTER TABLE "offers" ADD COLUMN "deleted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "deleted_reason" text;
--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_deletion_valid" CHECK (
  ("deleted_at" IS NULL AND "deleted_reason" IS NULL)
  OR ("deleted_at" IS NOT NULL AND "status" = 'inactive' AND "deleted_reason" IS NOT NULL AND "deleted_reason" IN ('seller', 'archive_expiry'))
);
