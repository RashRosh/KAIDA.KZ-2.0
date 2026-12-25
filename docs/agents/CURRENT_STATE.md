# Current state · Implementing PH4 (`pilot-api-abuse-hardening`) on `slice/pilot-api-abuse-hardening`

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `0ef6c687d463feb639aefc3764d30a990bdbbc8d` (PR #365 `PH3` merge; `KAIDA verify` `51722839220` PASS, `CodeQL` `51722839249` PASS, `OpenSSF Scorecard` `51722839218` PASS).
- **Latest checkpoint tag (`origin`):** `v0.0.157-pilot-config-logs-onboarding` (`3de0e387552c5a390c6fa8dbbcecfee089d3fe63 -> 0ef6c687d463feb639aefc3764d30a990bdbbc8d`, `KAIDA Controller`: `CHECKPOINT APPROVED`).
- **Active branch:** `slice/pilot-api-abuse-hardening` (from `0ef6c68`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) — CLOSED (`v0.0.155-pilot-deps-docker-build`, PR #363, `c20a58a`).**
- **PH2 (`pilot-db-roles-pool-backups`) — CLOSED (`v0.0.156-pilot-db-roles-pool-backups`, PR #364, `2cbbc7b`).**
- **PH3 (`pilot-config-logs-onboarding`) — CLOSED (`v0.0.157-pilot-config-logs-onboarding`, PR #365, `0ef6c68`).**

## Current task & next action

- **Current task:** implementing **PH4 (`pilot-api-abuse-hardening`)** via TDD per approved `docs/slices/pilot-api-abuse-hardening/SLICE_CONTRACT.md` (`EXECUTION_PLAN.md` §4.1а, step 4 of 7).
- **Verification seams (`PH4`, TDD skill §Seams):**
  - `tests/unit/push-endpoint-policy.test.ts` — catches SSRF/arbitrary Web Push endpoint domains, ports, credentials, and IP literals; leaves DB subscription cap to integration.
  - `tests/unit/same-origin.test.ts` — catches cross-origin / `Sec-Fetch-Site` CSRF and HTTPS-behind-Caddy `X-Forwarded-Proto` mismatches across mutating routes; leaves live Caddy header injection to Caddyfile config.
  - `tests/unit/public-rate-limit-lru-and-scopes.test.ts` — catches `429` bucket premature LRU eviction under key churn and validates new rate-limit scopes (`nearby-post`, `search-get`, `offer-route-get`, `report-context-get`, `visit-outcome-cookieless`).
  - `tests/unit/telegram-webhook-long-message.test.ts` — catches `400` retry storms on `> 512`-char Telegram messages (`513..5000` chars -> `{ kind: 'ignore' }` -> `200 OK`).
  - `tests/integration/pilot-api-abuse-hardening.test.ts` — catches uninvited buyer bypasses on `POST /api/seller/photos`, `GET /api/seller/address-suggestions` (preserving pre-setup autocomplete for invited sellers), and `POST /api/push/subscriptions` (plus 5-device FIFO eviction); catches `contact_verification_challenges` resend flood & `failed_attempts` rollback/brute-force (>5 failures -> `409 OTP_ATTEMPTS_EXHAUSTED` + delivery wipe); catches guest `GET /api/offers/[id]/report-context` blocking concurrent seller card updates (`0` `FOR UPDATE` / `lockCards`); catches cookieless `visit-outcome` flood & new route rate limits; catches `pnpm identity:purge` deleting active sessions/challenges or breaking under DML-only `kaida_app` role.
- **Next action:** execute vertical red → green TDD cycles for PH4, run full local verification + `KAIDA Controller` Pre-PR audit, open PR, pass CI, merge, and tag `v0.0.158-pilot-api-abuse-hardening`.

## Unclosed risks and constraints

- **Communication with PO:** speak strictly in plain human Russian without technical acronyms, library names, environment variable names, or Docker/SQL flags; reserve questions for real product/UX/budget decisions and explicit slice-start authorization.
- **VPS purchase on hold until `PH4–PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty).
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers.
