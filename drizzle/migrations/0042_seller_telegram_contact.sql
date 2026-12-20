-- seller-tg-contact (docs/slices/seller-tg-contact/SLICE_CONTRACT.md): the Seller's Telegram contact proved through the
-- KAIDA bot and keyed by the stable Telegram user id, single-use link tokens, and the per-point "show my Telegram" mark.
-- Additive migration: no existing row, table or column is modified or removed. The login link tables
-- (telegram_otp_links, telegram_otp_link_tokens) are a separate domain and are not touched.

CREATE TABLE "seller_telegram_contacts" (
  "seller_id" uuid PRIMARY KEY NOT NULL REFERENCES "sellers"("id") ON DELETE CASCADE,
  "telegram_user_id" bigint NOT NULL,
  "telegram_username" text,
  "linked_at" timestamp with time zone NOT NULL,
  "username_checked_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "seller_telegram_contacts_user_id_positive" CHECK ("telegram_user_id" > 0),
  CONSTRAINT "seller_telegram_contacts_username_format" CHECK ("telegram_username" IS NULL OR "telegram_username" ~ '^[a-z][a-z0-9_]{3,30}[a-z0-9]$')
);
--> statement-breakpoint
CREATE INDEX "seller_telegram_contacts_telegram_user_id_idx" ON "seller_telegram_contacts" ("telegram_user_id");
--> statement-breakpoint

CREATE TABLE "telegram_contact_link_tokens" (
  "token_digest" char(64) PRIMARY KEY NOT NULL,
  "seller_id" uuid NOT NULL REFERENCES "sellers"("id") ON DELETE CASCADE,
  "locale" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  CONSTRAINT "telegram_contact_link_tokens_digest_format" CHECK ("token_digest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "telegram_contact_link_tokens_locale_allowed" CHECK ("locale" IN ('ru', 'kk')),
  CONSTRAINT "telegram_contact_link_tokens_expiry_after_creation" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE INDEX "telegram_contact_link_tokens_expires_at_idx" ON "telegram_contact_link_tokens" ("expires_at");
--> statement-breakpoint
CREATE INDEX "telegram_contact_link_tokens_seller_created_idx" ON "telegram_contact_link_tokens" ("seller_id", "created_at" DESC);
--> statement-breakpoint

ALTER TABLE "locations" ADD COLUMN "telegram_verified_at" timestamp with time zone;
