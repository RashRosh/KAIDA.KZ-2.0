-- PH4 (pilot-api-abuse-hardening, docs/slices/pilot-api-abuse-hardening/SLICE_CONTRACT.md §2.2 & §2.7):
-- Additive failed-attempt counter and rate-limit history indexes for point contact verification challenges,
-- plus an expires_at index on auth_sessions for daily `pnpm identity:purge`.

ALTER TABLE "contact_verification_challenges" ADD COLUMN "failed_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "contact_verification_challenges" ADD CONSTRAINT "contact_verification_challenges_failed_attempts_nonnegative" CHECK ("failed_attempts" >= 0);
--> statement-breakpoint
CREATE INDEX "contact_verification_challenges_owner_created_at" ON "contact_verification_challenges" ("owner_user_id", "created_at");
--> statement-breakpoint
CREATE INDEX "contact_verification_challenges_phone_created_at" ON "contact_verification_challenges" ("phone_e164", "created_at");
--> statement-breakpoint
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions" ("expires_at");
