# AG-1 — Фундамент «Светлого атмосферного стекла» и собранная шкала `4/8/12/16 px` — Slice Contract

**Статус:** APPROVED — утверждён PO (2026-12-11).
**Base:** `main` (`v0.0.121-seller-manual-price-list`).
**Основание:** Решение PO 2026-12-11 — пересмотр визуального стандарта KAIDA.KZ 2.0 на «Светлое атмосферное стекло» (`atmospheric-glass` + дисциплина чистого фронтенд-дизайна), шаг 1 из 4 (`AG-1 → AG-2 → AG-3 → AG-4`, [EXECUTION_PLAN.md](../../product/EXECUTION_PLAN.md)).
**Граница доставки:** mobile + русский ([PROJECT_RULES.md](../../PROJECT_RULES.md) §18.5); **ноль изменений API, БД, бизнес-логики, маршрутов и текстов**.

---

## 1. Цель `AG-1`

Заложить единый фундамент новой визуальной системы во всех глобальных токенах и документах, чтобы все существующие экраны получили спокойную светлую атмосферную глубину, матовые стеклянные слои (верхние бары, навигация, карточки, шторки, тосты) и собранную шкалу радиусов **`4 / 8 / 12 / 16 px`**, не нарушая продуктовые инварианты и контраст WCAG AA.

---

## 2. Объём изменений `AG-1`

1. **Обновление `docs/product/DESIGN_BASELINE.md`:**
   - Фиксирует решение PO 2026-12-11: «Светлое атмосферное стекло» (статичный светлый градиентный холст, 3 уровня полупрозрачных стеклянных слоёв + `@media (prefers-reduced-transparency: reduce)` fallback, усиленный контраст `#1B0D22` / `#523A61` / `#6C517C`, `Medeo Sans`, `#9900CC`, собранная шкала `4 / 8 / 12 / 16 px`, `0 px` underline-вкладки, дисциплина чистого фронтенд-дизайна).
2. **Токены и стеклянные слои (`src/app/globals.css`, `src/app/seller/kaida.css`, `src/app/seller/kaida-app.css`, `src/app/seller/_kaida/seller-screen.module.css` и смежные CSS-модули `src/app/**/*.css`):**
   - Шкала радиусов: `--radius-tag: 4px`, `--radius-control: 8px`, `--radius-card: 12px`, `--radius-sheet: 16px` (`0 px` для underline-вкладок, `50%`/`999px` только для кругов).
   - Статичный светлый атмосферный градиент `--glass-canvas` и 3 уровня стеклянных слоёв (`--glass-card-*`, `--glass-bar-*`, `--glass-sheet-*`) + обязательный плотный fallback при `prefers-reduced-transparency: reduce`.
3. **Синхронизация CSS-гварда и pixel-ассертов радиусов:**
   - Обновление `tests/unit/shape-radii.test.ts` под `4 / 8 / 12 / 16 px` + проверка наличия токенов `--glass-*` и `prefers-reduced-transparency` fallback.
   - Узкая синхронизация жёстких pixel-ассертов радиусов в `tests/e2e/design-favourites.spec.ts`, `design-offer.spec.ts`, `design-search-results.spec.ts`, `design-seller-showcase.spec.ts`.

---

## 3. Сверка с CJM ([§3.1](../../PROJECT_RULES.md#31-сверка-с-cjm)) и границы безопасности

- **CJM:** все пути покупателя (`B02–B10`), продавца (`P2-04..P2-18`) и оператора (`X-01..X-03`) сохраняют 100% прежней логики, текстов и действий — меняется только визуальный слой.
- **Контраст и доступность:** основной текст `#1B0D22` (> 12:1), вторичный `#523A61` (> 6.5:1), плотный fallback при `prefers-reduced-transparency: reduce`, сохранение `prefers-reduced-motion` и тап-зон `>= 44 px`.
- **Верификация:** `typecheck`, `lint`, `unit` (`shape-radii`, `type-tracking`), `build`, целевые `design-*.spec.ts` E2E + скриншоты ключевых экранов покупателя и продавца (`360 px` и `320 px + 200%`).
