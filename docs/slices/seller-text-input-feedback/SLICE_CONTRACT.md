# Seller text input feedback

**Status:** CLOSED (PO 2026-12-04). Approved for implementation by the Product Owner on 2026-12-04. Base `0804d96`, verified product checkpoint `v0.0.109-road-distance-osrm`. Closure evidence: [Closure](#closure).

## Task and scope

The seller pastes a list, understands when it is being parsed, and finds the draft details that need attention. After a temporary failure the seller can retry the same list for the same trading point.

This covers the text input and draft review screens, their local styles and RU/KK copy. The API, parser, data model, rollout, authorization, editor, confirmation and publication mechanics remain governed by their existing contracts. Other screens and global tokens are outside the slice.

## Closed contracts and risks

This approval supersedes the **fixed field height only** in [real parser §16.1](../seller-ai-text-real-parser/SLICE_CONTRACT.md#16-connected-seller-journey-scope-adjustment-after-manual-acceptance-findings-po-2026-10-21). The six-line field was specifically approved in October. It is now allowed to grow within the screen. The persistent label, inner overflow and retention of source text continue. [E8](../design-seller-more-batch-text/SLICE_CONTRACT.md) still governs the rest of the cabinet. The existing [availability](../text-availability/SLICE_CONTRACT.md), [duplicates](../text-duplicates/SLICE_CONTRACT.md) and [switch-on](../text-switch-on/SLICE_CONTRACT.md) actions retain their separate confirmation paths.

Regression risks are text loss on failure and duplicate requests while the interface is busy. Prove both through the browser and existing request-id regression checks. This presentation slice introduces no DB migration, public API, authorization, retention or external service change.

## Acceptance

1. The labeled field grows with the list up to a viewport-dependent cap. The seller can reach and edit the last line by scrolling. The form can scroll to its action with the mobile keyboard open.
2. While the existing request is pending, a compact **Разбираем текст…** status has a violet-to-pink gradient and is announced once. Reduced motion shows a static equivalent. The status goes away on response, without an artificial delay or percentage.
3. Submission and changes to the text and point remain unavailable during the request. Recoverable retry reuses the same request ID, source text and point. Existing rules for edited lists, point changes and conflicts continue.
4. Errors explain what happened. Existing recovery paths remain available, including a single **Повторить** action and manual entry for recoverable failures. The error can be read without animation.
5. The review with drafts shows a brief instruction. Missing or uncertain data are emphasized next to that draft with a text explanation. Skipped, held, availability and empty results keep their own meanings and actions. Existing confirmation is still required to publish.
6. Input and review use lighter weights. Layout, control targets and text remain usable in RU/KK at 360 px and at 320 px with 200% text, including long input and error states.

## Verification and manual acceptance

Playwright checks field growth and end-of-list scrolling, in-flight feedback, reduced motion, recoverable failure, identical retry payload and review. Existing integration coverage checks request idempotency and existing browser checks cover point recovery, mixed drafts and publication. Run `pnpm verify` and branch CI on the final head.

On a phone, paste twelve list rows, edit the last one with the keyboard open, and reach Submit. Wait for the gradient, then use the error and retry controls on a fixture. On review, find the draft with missing data, open it, correct it and reach explicit confirmation. Check the same visual states in Kazakh and with enlarged text.

## CJM

Supports [P2-07.1–P2-07.3](../../product/CUSTOMER_JOURNEY_MAP.md#p2-07). The current path through review, draft editing and explicit confirmation is preserved. The visible change to field height is recorded above.

## Closure

- **PO acceptance (2026-12-04):** the user scenario was accepted («принято») on a closed stand built from the `d8b5c42` screens. Kazakh locale and enlarged text on a phone were not confirmed separately.
- **KAIDA Controller:** approved for merge on `d8b5c42` (2026-12-04).
- **Branch CI on `d8b5c42`:** `KAIDA verify` `47255795634` PASS, CodeQL and Dependency review PASS.
- **Implementation and merge:** PR #268 (`slice/seller-text-input-feedback`, final head `d8b5c42`) merged into `main` at `2160e08`.
- **Merged-main CI (`2160e08`):** `KAIDA verify` `47318734426` PASS, `CodeQL` `47318734434` PASS.
- **Checkpoint:** annotated tag `v0.0.110-seller-text-input-feedback` on `2160e08` is to be created on the PO computer after a direct PO command; until then `v0.0.109-road-distance-osrm` remains the latest tag.
