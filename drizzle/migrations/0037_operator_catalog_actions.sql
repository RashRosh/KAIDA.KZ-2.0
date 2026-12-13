-- operator-free-title-catalog (docs/slices/operator-free-title-catalog): the operator's «Проверено, каталог не нужен»
-- mark per card and the service log of catalog decisions. Additive: no existing table or row changes.

CREATE TABLE "operator_catalog_dismissals" (
  "card_id" uuid PRIMARY KEY NOT NULL,
  "operator_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "dismissed_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE "operator_catalog_audit" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "operator_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "action" text NOT NULL,
  "card_id" uuid,
  "product_id" uuid REFERENCES "products"("id"),
  "details" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "operator_catalog_audit_action_allowed" CHECK ("action" IN ('link_card', 'unlink_card', 'create_product', 'dismiss_card', 'undismiss_card'))
);
--> statement-breakpoint
CREATE INDEX "operator_catalog_audit_created_at_idx" ON "operator_catalog_audit" ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX "operator_catalog_audit_card_id_idx" ON "operator_catalog_audit" ("card_id");
