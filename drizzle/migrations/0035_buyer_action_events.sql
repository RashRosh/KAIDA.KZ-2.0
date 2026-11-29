-- buyer-action-events: buyer taps on «Маршрут» and contact buttons as events (not people, not visits). No user id, visitor
-- cookie or hash, session/device key, IP, user agent or geolocation; time is truncated to the hour by the writer.
-- Additive: existing rows are not touched.

CREATE TABLE "buyer_action_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "offer_id" uuid NOT NULL,
  "location_id" uuid NOT NULL,
  "seller_id" uuid NOT NULL,
  "action" text NOT NULL,
  "channel" text,
  "surface" text NOT NULL,
  "origin" text NOT NULL,
  CONSTRAINT "buyer_action_events_action_channel_check" CHECK (("action" = 'route' AND "channel" IS NULL)
    OR ("action" = 'contact' AND "channel" IS NOT NULL AND "channel" IN ('phone','whatsapp','telegram'))),
  CONSTRAINT "buyer_action_events_surface_check" CHECK ("surface" IN ('search','offer')),
  CONSTRAINT "buyer_action_events_origin_check" CHECK ("origin" IN ('organic','dev','test','synthetic'))
);
--> statement-breakpoint
CREATE INDEX "buyer_action_events_seller_location_idx" ON "buyer_action_events" ("origin", "seller_id", "location_id", "occurred_at");
--> statement-breakpoint
CREATE INDEX "buyer_action_events_occurred_at_idx" ON "buyer_action_events" ("occurred_at");
