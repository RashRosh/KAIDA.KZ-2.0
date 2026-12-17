# Current state — Step 3 contracts approved (2026-12-17); 3.2 merged, 3.3 in progress

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.140-production-kb-v2` at merge `0893f80374e41eed38232fe2ee191ab2b98cd994` (PR #328, Production KB v2 44/985/985 + `word-forms` 853 groups / 10,931 forms). Merged-main CI on `0893f80`: `KAIDA verify` `49268903528` PASS; `CodeQL` `49268903523` PASS.
- **Current main:** `4c40fe4` (PR #335, `O-PERF-PHOTOS` implementation, head `0a45110`, merged on PO «Влить» 2026-12-17). Includes migration `0039_public_photo_notify` and Caddy/deployment changes. No checkpoint tag after `v0.0.140` yet.
- **Merged after the tag (PO 2026-12-17):** PR #330 CI timeout `20 → 30` min in `.github/workflows/ci.yml` (workflow `KAIDA verify`); PR #333 `O-PERF-I18N` contract; PR #331 `O-PERF-PHOTOS` contract; PR #332 `O-CONCURRENCY-AUDIT` contract.
- **Merged-main CI on `4c40fe4`:** `CodeQL` `50097637604` PASS; `KAIDA verify` `50097637608` was in progress when this snapshot was written — check it before relying on main.
- **Merged-main CI on `8c33015`:** `KAIDA verify` `50090091755` PASS; `CodeQL` `50090091332` PASS. Earlier runs after the tag: `88e88db` `KAIDA verify` failed on one E2E test (see risks); `7361fdc` and `a8a2725` were cancelled by the next merge.

## Current task & next action

- **Pause ended (PO 2026-12-17).** All three Step 3 contracts are **APPROVED by PO 2026-12-17**:
  - Step 3.2 [`O-PERF-PHOTOS`](../slices/perf-photos/SLICE_CONTRACT.md) — Q1 = A, Q2 = A; implementation authorized.
  - Step 3.3 [`O-PERF-I18N`](../slices/perf-i18n/SLICE_CONTRACT.md) — D-1 = A, D-2 = A; implementation authorized.
  - Step 3.4 [`O-CONCURRENCY-AUDIT`](../slices/concurrency-audit/SLICE_CONTRACT.md) — D-1..D-4 = A; start only on a separate PO command.
- **Order (PO 2026-12-17):** 3.2 and 3.3 are implemented in parallel on separate `slice/…` branches (different files); each PR goes to `main` only after PO «да». 3.4 audit starts after 3.2 and 3.3 are merged, from the `main` SHA at that moment.
- **Active work:** 3.2 implementation is merged (PR #335); its closure (merged-main CI, contract closure section, checkpoint tag) is owned by the 3.2 task. 3.3 implementation is in progress on its own `slice/…` branch, not in `main`. Read the actual branch/PR before relying on this line.
- **Next action:** close 3.2 (CI → closure → tag), finish 3.3 per its contract (PO acceptance → merge → tag), then ask PO for the 3.4 start command.

## Unclosed risks and constraints

- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] «two photos become drafts…», `naturalWidth > 0` of blob previews was `false`) failed once on docs-only merge `88e88db` (run `50074563595`, 529 passed / 1 failed) and passed on `8c33015`. Cause not found; if it fails again, investigate before 3.2 work touches photos.
- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG` remains paused until PO provides a real Telegram `@username`.
- Formal Kazakh reviewer pass on new/updated KB v2 `KK` strings is deferred to a later localization pass (provisional KK policy).
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate` (also syncs 10,931 `word_form_groups` from `word-forms.v1.csv`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`). Full `pnpm verify` takes 17–19.5 min; CI limit is now 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
