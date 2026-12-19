-- market-text (docs/slices/market-text/SLICE_CONTRACT.md): the KAIDA-curated directory of Almaty markets and the Seller's
-- optional text place inside a market on a trading point (market, pavilion, row, stall, landmark).
-- Additive migration: no existing table or column is modified or removed; every existing point gets NULL in the new
-- columns. Market coordinates are deliberately not stored or copied into locations (P2-02.2: no unverified pin).

CREATE TABLE "markets" (
  "id" uuid PRIMARY KEY NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "name_ru" text NOT NULL,
  "name_kk" text NOT NULL,
  "city" text NOT NULL DEFAULT 'Алматы',
  "address_text" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 100,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "markets_name_ru_length" CHECK (char_length(btrim("name_ru")) BETWEEN 1 AND 120),
  CONSTRAINT "markets_name_kk_length" CHECK (char_length(btrim("name_kk")) BETWEEN 1 AND 120),
  CONSTRAINT "markets_address_text_length" CHECK (char_length(btrim("address_text")) BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE INDEX "markets_active_sort_idx" ON "markets" ("sort_order", "name_ru") WHERE "is_active" = true;
--> statement-breakpoint

-- The starter directory: 15 large Almaty markets with stable ids; a repeat is a no-op.
INSERT INTO "markets" ("id", "slug", "name_ru", "name_kk", "address_text", "sort_order") VALUES
  ('6d6b7400-0041-4000-8000-000000000001', 'zelenyy-bazar', 'Зелёный базар', 'Көк базар', 'Алматы, ул. Жибек Жолы, 53', 10),
  ('6d6b7400-0041-4000-8000-000000000002', 'altyn-orda', 'Алтын Орда', 'Алтын Орда', 'Алматы, пр. Райымбека (Алтын Орда)', 20),
  ('6d6b7400-0041-4000-8000-000000000003', 'barlyk', 'Барлык', 'Барлық', 'Алматы, пр. Райымбека / ул. Момышулы', 30),
  ('6d6b7400-0041-4000-8000-000000000004', 'tastak', 'Тастак', 'Тастақ', 'Алматы, ул. Толе би, 266', 40),
  ('6d6b7400-0041-4000-8000-000000000005', 'saryarka', 'Сарыарка', 'Сарыарқа', 'Алматы, мкр. 4, ул. Алтынсарина', 50),
  ('6d6b7400-0041-4000-8000-000000000006', 'optovka-rozybakieva', 'Оптовка на Розыбакиева', 'Розыбакиев көтерме базары', 'Алматы, ул. Розыбакиева, 33', 60),
  ('6d6b7400-0041-4000-8000-000000000007', 'turksib', 'Турксиб', 'Түрксіб', 'Алматы, пр. Суюнбая', 70),
  ('6d6b7400-0041-4000-8000-000000000008', 'barys', 'Барыс', 'Барыс', 'Алматы, пр. Райымбека, 212', 80),
  ('6d6b7400-0041-4000-8000-000000000009', 'zhetysu-semirechye', 'Жетысу-Семиречье', 'Жетісу-Семиречье', 'Алматы, Кульджинский тракт', 90),
  ('6d6b7400-0041-4000-8000-000000000010', 'kenzhekhan', 'Кенжехан', 'Кенжехан', 'Алматы, Северное кольцо', 100),
  ('6d6b7400-0041-4000-8000-000000000011', 'arystan', 'Арыстан', 'Арыстан', 'Алматы, мкр. Аксай-4', 110),
  ('6d6b7400-0041-4000-8000-000000000012', 'aynabulak', 'Айнабулак', 'Айнабұлақ', 'Алматы, мкр. Айнабұлақ-2', 120),
  ('6d6b7400-0041-4000-8000-000000000013', 'orbita', 'Орбита', 'Орбита', 'Алматы, мкр. Орбита-3', 130),
  ('6d6b7400-0041-4000-8000-000000000014', 'almaty-1', 'Базар Алматы-1', 'Алматы-1 базары', 'Алматы, ул. Станкевича', 140),
  ('6d6b7400-0041-4000-8000-000000000015', 'alatau-1', 'Алатау-1', 'Алатау-1', 'Алматы, Северное кольцо', 150)
ON CONFLICT ("slug") DO NOTHING;
--> statement-breakpoint

ALTER TABLE "locations"
  ADD COLUMN "market_id" uuid REFERENCES "markets"("id") ON DELETE RESTRICT,
  ADD COLUMN "market_custom_name" text,
  ADD COLUMN "market_pavilion" text,
  ADD COLUMN "market_row" text,
  ADD COLUMN "market_stall" text,
  ADD COLUMN "market_landmark" text,
  ADD CONSTRAINT "locations_market_custom_name_length" CHECK ("market_custom_name" IS NULL OR char_length(btrim("market_custom_name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "locations_market_choice_exclusive" CHECK (NOT ("market_id" IS NOT NULL AND "market_custom_name" IS NOT NULL)),
  ADD CONSTRAINT "locations_market_pavilion_length" CHECK ("market_pavilion" IS NULL OR char_length(btrim("market_pavilion")) BETWEEN 1 AND 60),
  ADD CONSTRAINT "locations_market_row_length" CHECK ("market_row" IS NULL OR char_length(btrim("market_row")) BETWEEN 1 AND 40),
  ADD CONSTRAINT "locations_market_stall_length" CHECK ("market_stall" IS NULL OR char_length(btrim("market_stall")) BETWEEN 1 AND 40),
  ADD CONSTRAINT "locations_market_landmark_length" CHECK ("market_landmark" IS NULL OR char_length(btrim("market_landmark")) BETWEEN 1 AND 200);
--> statement-breakpoint
CREATE INDEX "locations_market_id_idx" ON "locations" ("market_id") WHERE "market_id" IS NOT NULL;
