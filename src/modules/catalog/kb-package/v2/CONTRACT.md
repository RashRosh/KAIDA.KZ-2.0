# KAIDA Product KB Production Export v2

This package is the deterministic Product KB v2 dataset approved by the Product Owner on 2026-12-13.
It extends `kaida-kb-v1` (682 products, 210 aliases, 35 categories) while preserving every existing `KAIDA-Pxxxx` and `A-xxxxx` identity.

Package name: kaida-kb-v2
Package version: v2
Package schema version: 1
Base package: kaida-kb-v1 (v0.1.0-kb-foundation / 25a27637d3c131c6ab22f855e7d0d872745ea6e9)

## Datasets

- `products.csv`: 985 approved Products (682 preserved `LEGACY_APPROVED` with 13 targeted KK/category fixes + 303 `PO_APPROVED_V2` starting at `KAIDA-P0801`).
- `aliases.csv`: 985 production-safe aliases (210 preserved `LEGACY_ALIAS` + 775 `PO_APPROVED_V2` starting at `A-00301`), zero cross-product collisions.
- `categories.csv`: 44 categories (35 existing + 9 new: `SEMI_FINISHED`, `FROZEN_MEALS`, `SAUSAGES_DELI`, `KOREAN_SALADS`, `FISH_SMOKED_CURED`, `CANNED_FOOD`, `BAKING_GOODS`, `SWEETS_EASTERN`, `PLANT_BASED`).
- `manifest.json`: provenance, exact counts, and SHA-256 hashes of the four dataset files.

## PO Decisions Recorded (2026-12-13)

1. `SEMI_FINISHED` (53 items) and `FROZEN_MEALS` (18 items) are kept as two separate categories.
2. All 9 new categories are included together in v2 (985 products total).
3. Formal Kazakh reviewer pass on new/updated `KK` strings is deferred to a follow-up localization pass (does not block v2 import; provisional KK policy applies).

## Validation Guarantees

- Every `product_id` matches `^KAIDA-P[0-9]{4}$` and is unique.
- Every `alias_id` matches `^A-[0-9]{5}$` and is unique.
- Every `category_code` matches `^[A-Z0-9_]+$` and is unique.
- All 985 `canonical_name_ru` values are unique under `NFC(casefold(NFC(btrim)))`.
- All 985 `canonical_name_kk` values are unique under `NFC(casefold(NFC(btrim)))` (all 3 v1 KK collisions eliminated).
- Zero alias collisions against any other Product's canonical RU name, canonical KK name, or alias.
- Zero redundant aliases among new v2 aliases.
