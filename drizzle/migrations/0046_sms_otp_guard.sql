-- autocall-sms-otp: DB-backed anti-pumping, per-challenge idempotency, and durable cumulative budget guard
-- for AutoCall.kz SMS OTP delivery.
-- Stores zero PII, zero phone numbers, and zero OTP codes.
-- Additive migration: no existing table or column is modified or removed.

CREATE TABLE IF NOT EXISTS "auth_otp_sms_dispatches" (
  "challenge_id" uuid PRIMARY KEY NOT NULL,
  "day_utc" text NOT NULL,
  "purpose" text NOT NULL,
  "status" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  CONSTRAINT "auth_otp_sms_dispatches_day_utc_format" CHECK ("day_utc" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "auth_otp_sms_dispatches_purpose_allowed" CHECK ("purpose" IN ('login', 'point_contact')),
  CONSTRAINT "auth_otp_sms_dispatches_status_allowed" CHECK ("status" IN ('pending', 'sent', 'failed', 'ambiguous_timeout'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_otp_sms_dispatches_day_status_idx"
  ON "auth_otp_sms_dispatches" ("day_utc", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_otp_sms_dispatches_created_at_idx"
  ON "auth_otp_sms_dispatches" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_otp_sms_budget_counters" (
  "scope" text PRIMARY KEY NOT NULL,
  "total_attempts" integer NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "auth_otp_sms_budget_counters_scope_allowed" CHECK ("scope" IN ('global')),
  CONSTRAINT "auth_otp_sms_budget_counters_total_attempts_nonnegative" CHECK ("total_attempts" >= 0)
);
