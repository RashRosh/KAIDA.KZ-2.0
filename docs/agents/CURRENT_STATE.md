# Current state · P3 closed (v0.0.149) · Pilot queue P1–P3 complete (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified P3 merge on `main`:** `8284d487e688102cb0fc65d59af930b1812eb4df` (PR #350, head `251d281a74dcfb256a6e509c9c320e9d1dd4bde0`, merged 2026-12-19).
- **Latest checkpoint tag (`origin`):** `v0.0.149-pilot-perimeter-retention` at `8284d487e688102cb0fc65d59af930b1812eb4df`.
- **Merged-main CI on `8284d48`:** `KAIDA verify` `50484932141` PASS (attempt 2 after single unrelated `read ECONNRESET` flake in `offer-price-unit.spec.ts:137`); `CodeQL` `50484932103` PASS.
- **Completed roadmap & pilot milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`S18` `v0.0.137`, `S19` `v0.0.138`, KB v2 `v0.0.140`, tails `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), and the full 0-₸ Pilot Queue **P1 (`v0.0.147`) → P2 (`v0.0.148`) → P3 (`v0.0.149`)** are all `CLOSED`.

## Last completed

- **P3 (`pilot-perimeter-retention`) — CLOSED at `v0.0.149-pilot-perimeter-retention` (PR #350, `8284d48`):**
  - Direct-VPS Caddy perimeter (`ops/deployment/Caddyfile`, `Caddyfile.vps`, `docker-compose.yml`, `docker-compose.vps.yml`, `env.template`) forwarding `X-Kaida-Client-IP`, stripping spoofable proxy headers, preserving `perf-photos` + R3 TLS, running `otp-source-cleanup` (24h retention), and rotating Caddy/container logs (30d).
  - Bounded in-memory HMAC public POST rate limits (`src/modules/perimeter/public-rate-limit.ts`) on `POST /api/search`, `POST /api/offers/[id]/action-events`, `POST /api/offers/[id]/visit-outcome`, plus `GET /api/search?intent=...` event throttling (`off` in dev/CI, `trusted-proxy` on VPS; 0 raw IP storage/logging).
  - 365-day `pnpm moderation:purge` (preserving open reports, active removals, `visit_outcomes`, and `photos`), `systemd`/`cron`/`logrotate` schedules, `ops/deployment/scripts/rotate-backups.sh` (14d default, keeps last valid `manifest.json`), `pnpm deploy:verify-retention`, fail-closed `PURGE_SCHEDULER_VERIFIED=yes` preflight gate for `organic`, and `docs/ops/PILOT_PERIMETER_RETENTION.md`.
  - 0 DB migrations, 0 UI/CSS/i18n dictionary changes; independent KAIDA Controller PASS.

## Current task & next action

- **Active task:** `B-FUZZY-SUGGEST` (`docs/slices/fuzzy-suggest/SLICE_CONTRACT.md`, `APPROVED — PO 2026-12-19`, `D-1 = A`, `D-2 = A`, `3B`) on branch `slice/fuzzy-suggest` (base `d46fbd9`).
- **TDD seams:**
  - `rankSuggestions` / `suggestionLevel` (unit): ловит приоритет уровней 1–10, детерминизм, RU/KK/смешанный и негативный корпуса (`машина`, `аранина`); пропускает SQL-отбор и `pg_trgm` recall.
  - `createPublicRateLimiter` scope `'catalog-suggestions'` (unit): ловит порог `120 / 60 с`, `off`/`trusted-proxy`/`429`/`503`, отсутствие сырых IP; пропускает HTTP route wiring.
  - `setFirstEntryHandoff` / `consumeFirstEntryHandoff` (unit): ловит передачу `productId` и `entry='suggestion'` в one-shot handoff; пропускает навигацию браузера.
  - `suggestCatalogProducts` + `GET /api/catalog/suggestions` на PostgreSQL 18 с Production KB v2 (integration): ловит реальный `pg_trgm` recall, `word_form_groups`, 985/985 reachability, негативный корпус, p95 ≤ 50 мс, `429` + `Retry-After` и 0 записей в `search_events`; пропускает UI/клавиатуру/вёрстку.
  - `/` и `/welcome` в браузере (Playwright E2E на production build): ловит RU/KK ввод с опечатками, клавиатуру/ARIA, `AbortController`, деградацию `429`/`503`, `variant="menu"` светлое стекло, 320 px + 200 % без overflow, `/welcome` после `D1.1` и 0 `search_events` при наборе; пропускает продакшн-трафик.
- **Next action:** Завершить реализацию `B-FUZZY-SUGGEST` по TDD, прогнать локальную проверку (lint, typecheck, unit, integration, build, E2E) и передать diff независимому KAIDA Controller.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `SEARCH_EVENTS_ORIGIN=organic` and `BUYER_ACTION_EVENTS_ORIGIN=organic` stay `off` until VPS timers pass `pnpm deploy:verify-retention` (`PURGE_SCHEDULER_VERIFIED=yes`).
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET` on `8284d48` attempt 1); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
