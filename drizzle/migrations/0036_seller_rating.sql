-- seller-rating slice 2a (docs/slices/seller-rating): counting rules for the seller rating, seller reply to a complaint,
-- operator holds and exclusions. Additive: existing rows keep their values; new columns default to "no signal / not held".

-- §3.6: anonymous browser key on a tap, only to derive the server visit signal of a later answer. Never shown to sellers.
ALTER TABLE "buyer_action_events" ADD COLUMN "visitor_key_hash" text;
--> statement-breakpoint
ALTER TABLE "buyer_action_events" ADD CONSTRAINT "buyer_action_events_visitor_hash" CHECK ("visitor_key_hash" IS NULL OR "visitor_key_hash" ~ '^[a-f0-9]{64}$');
--> statement-breakpoint
CREATE INDEX "buyer_action_events_visitor_seller_idx" ON "buyer_action_events" ("visitor_key_hash", "seller_id", "occurred_at") WHERE "visitor_key_hash" IS NOT NULL;
--> statement-breakpoint

-- §3.5: an open anomaly or complaints-threshold record for one seller; resolved once by an operator.
CREATE TABLE "seller_rating_flags" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "seller_id" uuid NOT NULL REFERENCES "sellers"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" uuid REFERENCES "users"("id"),
  "resolution" text,
  "rationale" text,
  CONSTRAINT "seller_rating_flags_kind" CHECK ("kind" IN ('burst','new_accounts','complaints')),
  CONSTRAINT "seller_rating_flags_resolution" CHECK (
    ("resolved_at" IS NULL AND "resolved_by_user_id" IS NULL AND "resolution" IS NULL AND "rationale" IS NULL)
    OR ("resolved_at" IS NOT NULL AND "resolved_by_user_id" IS NOT NULL AND "resolution" IN ('count','exclude','reviewed')
      AND ("resolution" <> 'exclude' OR ("rationale" IS NOT NULL AND char_length(btrim("rationale")) BETWEEN 1 AND 300))
      AND ("kind" = 'complaints') = ("resolution" = 'reviewed'))
    -- PO 10.12: an anomaly hold ends by itself after 14 days; its answers then count only for buyers who look real.
    OR ("resolved_at" IS NOT NULL AND "resolved_by_user_id" IS NULL AND "resolution" = 'expired' AND "rationale" IS NULL
      AND "kind" <> 'complaints'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "seller_rating_flags_one_open" ON "seller_rating_flags" ("seller_id", "kind") WHERE "resolved_at" IS NULL;
--> statement-breakpoint

-- §3.3: server visit signal fixed at submission (events expire after 90 days, the rating window is 180).
ALTER TABLE "visit_outcomes" ADD COLUMN "server_visit_signal" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- §3.5: an answer held by an open anomaly record does not count until the operator resolves it.
ALTER TABLE "visit_outcomes" ADD COLUMN "rating_hold_flag_id" uuid REFERENCES "seller_rating_flags"("id");
--> statement-breakpoint
CREATE INDEX "visit_outcomes_seller_verified_time" ON "visit_outcomes" ("seller_id", "created_at") WHERE "is_verified";
--> statement-breakpoint

-- §3.4: one immutable seller reply per complaint.
CREATE TABLE "offer_report_seller_replies" (
  "report_id" uuid PRIMARY KEY NOT NULL REFERENCES "offer_reports"("id") ON DELETE CASCADE,
  "seller_id" uuid NOT NULL REFERENCES "sellers"("id") ON DELETE CASCADE,
  "reply" text NOT NULL,
  "comment" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "offer_report_seller_replies_reply" CHECK ("reply" IN ('fixed','disagree')),
  CONSTRAINT "offer_report_seller_replies_comment" CHECK (char_length("comment") <= 300)
);
--> statement-breakpoint

-- §3.5: operator exclusion of one answer from the rating, with a reason (audit record, never updated).
CREATE TABLE "visit_outcome_rating_exclusions" (
  "outcome_id" uuid PRIMARY KEY NOT NULL REFERENCES "visit_outcomes"("id") ON DELETE CASCADE,
  "operator_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "flag_id" uuid REFERENCES "seller_rating_flags"("id"),
  "rationale" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "visit_outcome_rating_exclusions_rationale" CHECK (char_length(btrim("rationale")) BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION preserve_seller_rating_audit() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'seller rating audit rows are immutable';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "offer_report_seller_replies_immutable" BEFORE UPDATE ON "offer_report_seller_replies"
  FOR EACH ROW EXECUTE FUNCTION preserve_seller_rating_audit();
--> statement-breakpoint
CREATE TRIGGER "visit_outcome_rating_exclusions_immutable" BEFORE UPDATE ON "visit_outcome_rating_exclusions"
  FOR EACH ROW EXECUTE FUNCTION preserve_seller_rating_audit();
