# Buyer navigation: one bottom bar on every buyer screen

**Status:** CLOSED (PO 2026-12-09). Closure evidence: [Closure](#closure). Approved by the Product Owner on 2026-12-09 («согласен» on the navigation audit recommendation). Base `96dd329`, latest checkpoint tag `v0.0.109-road-distance-osrm`.

## Task and scope

A buyer moving between Search, Nearby, Saved and «Ещё» always sees the same bottom navigation, so «Сохранённое» never disappears and the bar never changes its look.

Before this slice the composition of the buyer bar depended on whether the screen itself was migrated: Search, Nearby and Saved showed four new-design items (Поиск · Рядом · Сохранённое · Ещё), while «Ещё», sign-in (`/login`), First Entry (`/welcome`) and the brief Search loading state showed three legacy items (Поиск · Рядом · Ещё) with other icons and another active marker. «Ещё» also repeated «Сохранённое» as a list row, although [D4](../design-favourites/SLICE_CONTRACT.md) made it a navigation section.

In scope: the buyer bottom navigation (items, icons, active state, its own styles) on every buyer screen that shows it; removal of the «Сохранённое» row from «Ещё».

Out of scope: the seller cabinet navigation; which screens show or hide the bar (Offer, point storefront and seller sub-flows keep their rule); the rest of «Ещё», `/login` and `/welcome` presentation (still not migrated) apart from the PO adjustments below; the sign-in hint wording; global tokens.

PO adjustments after the screenshots (2026-12-09): the First Entry headline is halved (34/38 → 17/20 px) and flows across the full width instead of three forced lines, and the Saved empty and guest states use unitless line spacing by standard (title 1.25 per the Material 3 title scale, text 1.5 per WCAG 1.4.8; previously fixed 28 px and 22 px). Neither changes the rest of either screen.

## Closed contracts and risks

[D2](../design-search-sort/SLICE_CONTRACT.md) defined the four-item bar for started Search; [D4](../design-favourites/SLICE_CONTRACT.md) made «Сохранённое» a bar section «вместо возврата в «Ещё»». This slice extends the same bar to the remaining buyer screens and does not change their contracts. [D1 First Entry](../design-first-entry/SLICE_CONTRACT.md) stays deferred: only its bottom bar changes, because the PO decision of 2026-12-09 covers every buyer screen. The `ux1a-app-shell` assertion «not-yet-migrated routes keep the original three» is a stale regression assumption and is updated.

Risks: a legacy screen's `.kaida` tokens changing the bar's look (the bar sets its own tokens); four labels not fitting at 320 px; losing the way to the saved list from «Ещё» (the bar tab replaces the row). No API, data, authorization or migration change.

## Acceptance

1. Search home, started Search, Search loading, Nearby, Saved, «Ещё», `/login` and `/welcome` show the same four items in the order Поиск · Рядом · Сохранённое · Ещё, with the same icons.
2. Exactly one item is active and marked `aria-current="page"`; on «Ещё» and `/login` it is «Ещё», on `/welcome` it is «Поиск».
3. Height, background, top border, item colours and the active pill are identical on every screen above.
4. «Ещё» no longer has a «Сохранённое» row; sign-in, language, the seller entry and the disclaimer stay.
5. The «Сохранённое» tab from «Ещё» opens `/favourites` with that tab active.
6. Labels are not clipped and there is no horizontal overflow at 360 px and at 320 px with enlarged text.
7. Seller navigation, Offer and point storefront without a bar are unchanged.

## Verification and manual acceptance

New Playwright `buyer-nav-unify.spec.ts` (mobile, 2x screenshots) checks 1–6 across all screens; `ux1a-app-shell.spec.ts` is updated to the four-item bar everywhere; existing navigation, favourites, First Entry, Offer and seller-shell specs cover 7. Run `pnpm verify` and branch CI on the final head.

Manual: on a phone open Search, tap «Ещё», «Сохранённое», «Рядом», then the sign-in from «Ещё»: the bar stays the same and only the highlighted tab moves.

## CJM

| Steps and basis | Author's view | Decision |
|---|---|---|
| [P1-09.2](../../product/CUSTOMER_JOURNEY_MAP.md#p1-09) «Открываю Избранное» and the unified «Сохранённое» list (PO 24.11.2026). On `96dd329` the list is reachable from the bar only on migrated screens and from a row in «Ещё». | **Согласен.** One permanent tab is the shortest stable entry to the saved list from any buyer screen; acceptance 1, 4, 5. | PO decision 2026-12-09 on the navigation audit; no new deviation. |

## Closure

- **PO acceptance (2026-12-09):** «все ок. принято» on the 2x screenshots (`360 px`, `320 px + 200%`), including the adjustments above.
- **KAIDA Controller:** not run. PO decision 2026-12-09: purely visual slices close on green CI and PO acceptance; the Controller stays for slices with data, API or migrations.
- **Branch CI on `e421ae7`:** `KAIDA verify` `48406346573` / `48406337918` PASS, `CodeQL` `48406346582` PASS, Dependency review PASS.
- **Implementation and merge:** PR #271 (`slice/buyer-nav-unify`, final head `e421ae7`) merged into `main` at `bcc7110`.
- **Merged-main CI (`bcc7110`):** `KAIDA verify` `48408816374` PASS, `CodeQL` `48408816583` PASS.
- **Checkpoint:** annotated tag `v0.0.112-buyer-nav-unify` on `bcc7110` is to be created on the PO computer after a direct PO command.
