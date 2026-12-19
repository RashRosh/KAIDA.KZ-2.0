-- pilot-auth-telegram-otp (docs/slices/pilot-auth-telegram-otp): Telegram OTP delivery links,
-- short-lived encrypted link tokens, immutable operator manual OTP audit log, and pilot seller allowlist.
-- Additive migration: no existing table or column is modified or removed.

CREATE TABLE "telegram_otp_links" (
  "phone_e164" text PRIMARY KEY NOT NULL,
  "telegram_user_id" bigint NOT NULL UNIQUE,
  "telegram_chat_id" bigint NOT NULL,
  "linked_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "telegram_otp_links_phone_e164_format" CHECK ("phone_e164" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint

CREATE TABLE "telegram_otp_link_tokens" (
  "token_digest" char(64) PRIMARY KEY NOT NULL,
  "purpose" text NOT NULL,
  "challenge_id" uuid NOT NULL,
  "phone_e164" text NOT NULL,
  "code_encrypted" text,
  "pending_telegram_user_id" bigint,
  "locale" text NOT NULL DEFAULT 'ru',
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "delivered_at" timestamp with time zone,
  "operator_revealed_at" timestamp with time zone,
  CONSTRAINT "telegram_otp_link_tokens_digest_format" CHECK ("token_digest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "telegram_otp_link_tokens_purpose_allowed" CHECK ("purpose" IN ('login', 'point_contact')),
  CONSTRAINT "telegram_otp_link_tokens_phone_e164_format" CHECK ("phone_e164" ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT "telegram_otp_link_tokens_locale_allowed" CHECK ("locale" IN ('ru', 'kk')),
  CONSTRAINT "telegram_otp_link_tokens_expiry_after_creation" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE INDEX "telegram_otp_link_tokens_phone_purpose_created_idx" ON "telegram_otp_link_tokens" ("phone_e164", "purpose", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "telegram_otp_link_tokens_expires_at_idx" ON "telegram_otp_link_tokens" ("expires_at");
--> statement-breakpoint
CREATE INDEX "telegram_otp_link_tokens_pending_user_active_idx" ON "telegram_otp_link_tokens" ("pending_telegram_user_id") WHERE ("delivered_at" IS NULL AND "operator_revealed_at" IS NULL);
--> statement-breakpoint

CREATE TABLE "operator_manual_otp_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "operator_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "target_phone_e164" text NOT NULL,
  "purpose" text NOT NULL,
  "challenge_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "operator_manual_otp_events_phone_e164_format" CHECK ("target_phone_e164" ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT "operator_manual_otp_events_purpose_allowed" CHECK ("purpose" IN ('login', 'point_contact')),
  CONSTRAINT "operator_manual_otp_events_reason_length" CHECK (char_length(trim("reason")) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE INDEX "operator_manual_otp_events_created_at_idx" ON "operator_manual_otp_events" ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX "operator_manual_otp_events_phone_created_idx" ON "operator_manual_otp_events" ("target_phone_e164", "created_at" DESC);
--> statement-breakpoint

CREATE TABLE "pilot_seller_allowlist" (
  "phone_e164" text PRIMARY KEY NOT NULL,
  "note" text NOT NULL DEFAULT '',
  "added_by_user_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "pilot_seller_allowlist_phone_e164_format" CHECK ("phone_e164" ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT "pilot_seller_allowlist_note_length" CHECK (char_length("note") <= 200)
);
