# Current state · Verifying PH3 (`pilot-config-logs-onboarding`) on `slice/pilot-config-logs-onboarding`

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `2cbbc7bec82cbf49cd1bdc43edcdc982d3ef9b0a` (PR #364 `PH2` merge; `KAIDA verify` `50680531783` PASS, `CodeQL` `50680531833` PASS, `OpenSSF Scorecard` `50680531795` PASS).
- **Latest checkpoint tag (`origin`):** `v0.0.156-pilot-db-roles-pool-backups` (`a848314d07c14910084af1afc19b80481ecc4d05 -> 2cbbc7bec82cbf49cd1bdc43edcdc982d3ef9b0a`, `KAIDA Controller`: `CHECKPOINT APPROVED`).
- **Active branch:** `slice/pilot-config-logs-onboarding` (from `2cbbc7b`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) — CLOSED (`v0.0.155-pilot-deps-docker-build`, PR #363, `c20a58a`).**
- **PH2 (`pilot-db-roles-pool-backups`) — CLOSED (`v0.0.156-pilot-db-roles-pool-backups`, PR #364, `2cbbc7b`).**
- **PH3 (`pilot-config-logs-onboarding`) — Implemented via TDD per approved `docs/slices/pilot-config-logs-onboarding/SLICE_CONTRACT.md`:**
  1. `BUYER_REPORTS_LOCAL_TESTING` forwarded in `ops/deployment/docker-compose.yml` (`x-app-environment`), `KAIDA_PUBLIC_DOMAIN` forwarded in `tools`, pilot defaults set in `ops/deployment/env.template`, and fail-closed `KAIDA_PUBLIC_DOMAIN` rules (`trusted-proxy`, `BUYER_REPORTS_LOCAL_TESTING=1`, mandatory `WEB_PUSH_VAPID_*`) enforced in `ops/deployment/preflight-rules.ts` while preserving local R3 mode without `KAIDA_PUBLIC_DOMAIN`.
  2. `ops/deployment/Caddyfile.vps` and `ops/deployment/Caddyfile` updated with JSON `format filter` scrubbing client IPs, sensitive query params (`q`, `lat`, `lng`, `token`, `phone`), and secret headers (`Cookie`, `Authorization`, `X-Telegram-Bot-Api-Secret-Token`, `X-Kaida-Client-IP`, `Forwarded`, `X-Forwarded-For`, `X-Real-IP`, `Set-Cookie`), `Strict-Transport-Security "max-age=31536000"` on `Caddyfile.vps`, and `256KB` body ceiling for ordinary routes vs `16MB` on media upload routes.
  3. Safe `pnpm telegram:webhook:set` (`ops/deployment/telegram-webhook.ts`) and `pnpm push:generate-vapid` (`ops/deployment/generate-vapid.ts`) CLIs added alongside the clean-VPS Almaty OSM address import & webhook runbook in `docs/ops/PILOT_PERIMETER_RETENTION.md`.

## Current task & next action

- **Current task:** local verification (`lint`, `typecheck`, `test:unit`, live `caddy:2.10.2-alpine` Docker integration test, `build`) and independent `KAIDA Controller` pre-PR audit for **PH3 (`pilot-config-logs-onboarding`)**.
- **Verification seams (`PH3`):**
  - `tests/unit/deployment-preflight.test.ts` — proves `KAIDA_PUBLIC_DOMAIN` fail-closed rules, `WEB_PUSH_VAPID_*` validation, local R3 compatibility, compose forwarding, and runbook completeness.
  - `tests/integration/caddy-log-privacy-and-limits.test.ts` — proves `caddy validate` on both Caddyfiles, real `access.log` IP/query/header scrubbing, `Strict-Transport-Security`, and `413` on `> 256KB` JSON vs `200` on `> 256KB` `/api/seller/photos`.
  - `tests/unit/telegram-webhook-setup.test.ts` — proves `setWebhook` + `getWebhookInfo` verification, zero secret leakage on success/error, and VAPID key generation.
- **Next action:** pass `KAIDA Controller` pre-PR audit, commit & push `slice/pilot-config-logs-onboarding`, open PR, pass branch CI, merge, verify merged-main CI, and push annotated tag `v0.0.157-pilot-config-logs-onboarding`.

## Unclosed risks and constraints

- **Communication with PO:** speak strictly in plain human Russian without technical acronyms, library names, environment variable names, or Docker/SQL flags; reserve questions for real product/UX/budget decisions and explicit slice-start authorization.
- **VPS purchase on hold until `PH3–PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty).
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers.
