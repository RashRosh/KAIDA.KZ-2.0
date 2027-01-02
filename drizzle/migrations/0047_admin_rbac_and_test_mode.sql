-- admin-rbac-test-mode (docs/slices/admin-rbac-test-mode/SLICE_CONTRACT.md):
-- 1) Server-side Admin RBAC (OWNER / SUPERUSER) bound to users.id + immutable audit log + session step-up column.
-- 2) Isolated TEST MODE namespace (test_seed_batches + nullable test_batch_id on sellers, locations, offers, photos).
-- Additive migration: zero destructive changes to existing tables or rows.

CREATE TABLE IF NOT EXISTS "admin_roles" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "granted_by_user_id" uuid REFERENCES "users"("id"),
  "granted_at" timestamp with time zone NOT NULL DEFAULT now(),
  "revoked_at" timestamp with time zone,
  "revoked_by_user_id" uuid REFERENCES "users"("id"),
  CONSTRAINT "admin_roles_role_allowed" CHECK ("role" IN ('owner', 'superuser'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "admin_roles_single_active_owner_uq"
  ON "admin_roles" ((1))
  WHERE "role" = 'owner' AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_roles_active_role_idx"
  ON "admin_roles" ("role")
  WHERE "revoked_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "admin_role_audit_log" (
  "id" uuid PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  "actor_user_id" uuid REFERENCES "users"("id"),
  "action" text NOT NULL,
  "target_user_id" uuid REFERENCES "users"("id"),
  "target_role" text,
  "reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "admin_role_audit_log_action_allowed" CHECK (
    "action" IN (
      'bootstrap_owner',
      'grant_superuser',
      'revoke_superuser',
      'denied_privilege_change',
      'test_mode_enable',
      'test_mode_disable'
    )
  ),
  CONSTRAINT "admin_role_audit_log_target_role_allowed" CHECK (
    "target_role" IS NULL OR "target_role" IN ('owner', 'superuser')
  ),
  CONSTRAINT "admin_role_audit_log_reason_length" CHECK (
    "reason" IS NULL OR char_length(btrim("reason")) <= 240
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_role_audit_log_created_at_idx"
  ON "admin_role_audit_log" ("created_at" DESC, "id" DESC);
--> statement-breakpoint
ALTER TABLE "auth_sessions"
  ADD COLUMN IF NOT EXISTS "step_up_verified_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_seed_batches" (
  "batch_id" text PRIMARY KEY NOT NULL,
  "product_count" integer NOT NULL,
  "offer_count" integer NOT NULL,
  "synthetic_owner_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_by_user_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "test_seed_batches_batch_id_format" CHECK ("batch_id" ~ '^[a-z0-9][a-z0-9_-]{2,63}$'),
  CONSTRAINT "test_seed_batches_product_count_exact_20" CHECK ("product_count" = 20),
  CONSTRAINT "test_seed_batches_offer_count_at_least_20" CHECK ("offer_count" >= 20)
);
--> statement-breakpoint
ALTER TABLE "sellers"
  ADD COLUMN IF NOT EXISTS "test_batch_id" text REFERENCES "test_seed_batches"("batch_id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sellers_test_batch_id_idx"
  ON "sellers" ("test_batch_id")
  WHERE "test_batch_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "locations"
  ADD COLUMN IF NOT EXISTS "test_batch_id" text REFERENCES "test_seed_batches"("batch_id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "locations_test_batch_id_idx"
  ON "locations" ("test_batch_id")
  WHERE "test_batch_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "offers"
  ADD COLUMN IF NOT EXISTS "test_batch_id" text REFERENCES "test_seed_batches"("batch_id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "offers_test_batch_id_idx"
  ON "offers" ("test_batch_id")
  WHERE "test_batch_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "photos"
  ADD COLUMN IF NOT EXISTS "test_batch_id" text REFERENCES "test_seed_batches"("batch_id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "photos_test_batch_id_idx"
  ON "photos" ("test_batch_id")
  WHERE "test_batch_id" IS NOT NULL;
