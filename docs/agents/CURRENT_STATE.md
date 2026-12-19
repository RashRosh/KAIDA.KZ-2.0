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

- **Active queue:** Empty. Codebase is pilot-ready (P1–P3 closed); remaining live-ops launch actions require only VPS rental & deployment when budget allows (`O-PAID-INFRA`).
- **Next action:** PO decision on either (a) pausing code work until VPS deployment (`O-PAID-INFRA`), or (b) selecting the next zero-cost (0 ₸) backlog item(s) from `docs/product/EXECUTION_PLAN.md` (requires PO approval + Slice Contract before any code).

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `SEARCH_EVENTS_ORIGIN=organic` and `BUYER_ACTION_EVENTS_ORIGIN=organic` stay `off` until VPS timers pass `pnpm deploy:verify-retention` (`PURGE_SCHEDULER_VERIFIED=yes`).
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET` on `8284d48` attempt 1); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
