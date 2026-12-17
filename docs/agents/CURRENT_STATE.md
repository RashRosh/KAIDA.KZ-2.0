# Current state — Step 3.2 and 3.3 merged (2026-12-17); 3.4 audit started

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.140-production-kb-v2` at merge `0893f80374e41eed38232fe2ee191ab2b98cd994` (PR #328, Production KB v2 44/985/985 + `word-forms` 853 groups / 10,931 forms). Merged-main CI on `0893f80`: `KAIDA verify` `49268903528` PASS; `CodeQL` `49268903523` PASS.
- **Current main:** `55d0b78` (PR #336, `O-PERF-I18N` implementation, head `94931ba`, merged on PO «Влить» 2026-12-17). No checkpoint tag after `v0.0.140` yet.
- **Merged after the tag (PO 2026-12-17):** PR #330 CI timeout `20 → 30` min in `.github/workflows/ci.yml` (workflow `KAIDA verify`); PRs #331 / #333 / #332 — contracts `O-PERF-PHOTOS` / `O-PERF-I18N` / `O-CONCURRENCY-AUDIT`; PR #335 `O-PERF-PHOTOS` implementation (merge `4c40fe4`, migration `0039_public_photo_notify`, Caddy/deployment changes); PR #334 docs; PR #336 `O-PERF-I18N` implementation.
- **Merged-main CI on `55d0b78`:** `KAIDA verify` `50114383343` PASS; `CodeQL` `50114383297` PASS.
- **Merged-main CI on `4c40fe4`:** `KAIDA verify` `50097637608` PASS; `CodeQL` `50097637604` PASS.

## Last completed

- **Step 3.3 `O-PERF-I18N` merged** (PR #336, `55d0b78`): `src/i18n/messages.ts` split into `src/i18n/dictionaries/{buyer,seller}.{ru,kk}.ts`, loaded via `import()`. Buyer page dictionary: 218,645 B → 22,500 B (`ru`; gzip 50,071 → 6,566), no seller keys, no second language. 275 unused texts kept in the seller dictionary (`D-2 = A`), list for `O-TRANSL`: `docs/slices/perf-i18n/UNUSED_KEYS.md`.

## Current task & next action

- **Active work:** Step 3.4 [`O-CONCURRENCY-AUDIT`](../slices/concurrency-audit/SLICE_CONTRACT.md) started on PO command 2026-12-17 («Запускай»), from `main` `55d0b78`, on its own branch. Read the actual branch/PR before relying on this line.
- **Open after merge:** closure of 3.2 and 3.3 (contract closure sections, checkpoint tags) is not done yet.
- **Next action:** finish the 3.4 audit per its contract; close 3.2 and 3.3; then Step 4 (pilot launch gates) per `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] «two photos become drafts…», `naturalWidth > 0` of blob previews was `false`) failed once on docs-only merge `88e88db` (run `50074563595`); merged-main runs since then are green. Cause not found; if it fails again, investigate.
- **`/login` hydration mismatch (React #418)** exists on `main` before and after 3.3: `AuthModal` returns `null` on the server and a portal in the browser. Found in PR #336, out of its scope; needs a separate small fix.
- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG`: PO gave a **provisional** Telegram support username `@kaidasup` (2026-12-17, «условно»), not final. Implementation still needs a separate PO permission; the account itself is not created by the agent.
- Formal Kazakh reviewer pass on new/updated KB v2 `KK` strings is deferred to a later localization pass (provisional KK policy).
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate` (also syncs 10,931 `word_form_groups` from `word-forms.v1.csv`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`). Full `pnpm verify` takes 17–20 min; CI limit is now 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
