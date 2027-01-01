# ASTAP — Desktop Design Standard (`>= 1024 px`)

**Статус:** утверждённый Product Owner стандарт для desktop-поверхностей (`>= 1024 px`). Дополняет [DESIGN_BASELINE.md](DESIGN_BASELINE.md), не изменяя mobile-интерфейс (`< 1024 px`) и обязательные границы [PROJECT_RULES.md](../PROJECT_RULES.md) (§18.2–§18.5).

**Концепция:** чистые поверхности `#FFFFFF` (`--bg-sheet`), структурный холст `#F3F5F8` (`--bg-canvas`), точный бренд ASTAP `#9900CC` (`--brand`, 1:1 паритет палитры с CreelMark, единый канонический реестр в `src/app/globals.css`), единый вариативный шрифт `Medeo Sans` и единый реестр линейных иконок `KaidaIcon` ([ICON_REGISTRY.md](ICON_REGISTRY.md)). Ноль декоративных hero-баннеров, ноль градиентов и фоновой дымки на desktop, ноль выдуманных метрик, ноль «карточек внутри карточек», запрет на новые произвольные цветовые литералы вне `globals.css`.

---

## 1. Навигационная архитектура (`>= 1024 px`)

### 1.1 Покупатель (Buyer) — Full-Bleed Sticky Top Bar (`56 px`)

- **Зачем Top Bar:** покупатель решает короткую задачу сравнения цен и точек по городу. Однострочная шапка сохраняет всю ширину экрана под поиск, сортировку и выдачу.
- **WCAG 2.4.3 Tab-порядок:** `<BuyerNav>` рендерится в DOM **до** основного контента страницы (`<BuyerTopBar>` перед `{top}` и `{children}` в `BuyerScreen`). Ниже `1024 px` мобильная нижняя панель визуально закрепляется внизу flex-колонки `.ph` через `order: 99`, сохраняя мобильную геометрию без изменений.
- **Структура одной строки (`height: 56 px`, `position: sticky; top: 0; z-index: 30`, фон `var(--astap-surface)` / `#FFFFFF`, нижняя граница `1 px solid var(--astap-line)`, внутренний контейнер `max-width: 1440 px`):**
  - Слева: фирменный логотип **ASTAP** (`BrandWordmark`, `height: 22px`, цвет `#9900CC`, ссылка на `/`).
  - Рядом: строго 4 однострочных пункта основной навигации (`Поиск`, `Рядом`, `Сохранённое`, `Ещё`) с сохранением маршрутов, `aria-current="page"` и `aria-label="Основная навигация"`.
  - Справа: спокойная кнопка перехода роли `Кабинет продавца` (`/seller`, локализована RU/KK).
- **Zero double header:** на главной покупателя (`/`) мобильная шапка, содержащая только логотип, скрывается на `>= 1024 px`. Остальные заголовки страниц и поисковые формы рендерятся на чистом холсте `var(--astap-canvas)` (`#F3F5F8`) без второй белой/стеклянной полосы.

### 1.2 Продавец (Seller) — Левый Sticky Workspace Sidebar (`232 px` / `204 px`)

- **Зачем Sidebar:** кабинет продавца — рабочий инструмент с плотными таблицами цен, списками товаров и формами. Постоянная левая колонка отдаёт рабочей зоне всю вертикальную высоту экрана.
- **Сетка оболочки:** на `>= 1024 px` экран с `<Nav>` перестраивается в CSS Grid:
  - `1024–1279 px`: `204px minmax(0, 1fr)`;
  - `>= 1280 px`: `var(--desktop-sidebar-w, 232px) minmax(0, 1fr)`;
  - максимальная ширина оболочки: `1600px` по центру, рабочая область до `var(--desktop-seller-max, 1240px)`.
- **Структура сайдбара (`position: sticky; top: 0; height: 100dvh; background: var(--astap-surface); border-right: 1px solid var(--astap-line)`):**
  - Верх: знак **ASTAP** (`BrandMark` с вариантом `tile`, `28×28`, `#9900CC` + `#FFFFFF`, радиус `6 px`) + подпись `ASTAP` / `Кабинет`.
  - Главный CTA: кнопка `+ Добавить товар` (`data-testid="nav-add-product"`, фон `--astap-action: #9900CC`, hover `--astap-action-hover: #7B06A4`).
  - Разделы в точном порядке маршрутов: `Витрина` (`/seller`), `Цены` (`/seller/price-list`), `Точки` (`/seller/points`), `Ещё` (`/seller/more`).
  - Низ сайдбара (закреплён через `margin-top: auto`): явный переключатель роли `Режим покупателя` (`href="/"`, иконка `switch-role`, с поддержкой dirty-navigation guard при несохранённых правках).
- **Обратная совместимость `< 1024 px`:** ниже `1024 px` сохраняется 5-пунктовая мобильная нижняя панель без каких-либо изменений.

---

## 2. Токены цвета, поверхностей, контейнеров, типографики и радиусов

### 2.1 Канонические токены (1:1 CreelMark parity, `src/app/globals.css`)

```css
:root {
  /* Brand & action (WCAG 2.1 AA >= 4.5:1; 6.51:1 on #FFFFFF) */
  --brand: #9900CC;
  --brand-hover: #7B06A4;
  --brand-deep: #4C0566;
  --brand-soft: #F8EDFC;
  --astap-brand: #9900CC;
  --astap-action: #9900CC;
  --astap-action-hover: #7B06A4;
  --astap-action-soft: #F8EDFC;
  --astap-action-border: rgba(153, 0, 204, 0.28);

  /* Crisp desktop & mobile surfaces (solid, zero gradient haze) */
  --bg-canvas: #F3F5F8;
  --bg-sheet: #FFFFFF;
  --bg-tint: #EFF2F6;
  --astap-canvas: #F3F5F8;
  --astap-surface: #FFFFFF;
  --astap-sunken: #EFF2F6;

  /* Ink & borders (control >= 3:1 WCAG 1.4.11) */
  --ink: #171717;
  --ink-2: #4A4A4F;
  --ink-muted: #6E6E73;
  --hairline: rgba(15, 23, 42, 0.09);
  --hairline-strong: rgba(15, 23, 42, 0.18);
  --ctrl-border-visible: #7B8798;
  --astap-line: rgba(15, 23, 42, 0.09);
  --astap-line-strong: rgba(15, 23, 42, 0.18);
  --astap-line-control: #7B8798;

  /* Desktop layout geometry */
  --desktop-buyer-max: 1360px;
  --desktop-buyer-wide: 1440px;
  --desktop-seller-max: 1240px;
  --desktop-sidebar-w: 232px;
  --desktop-topbar-h: 56px;
}
```

- **Гигиена холста и скроллбара:** `body` использует сплошной фон `var(--astap-canvas)` (`#F3F5F8`), устраняя цветные полосы и дымку по краям. `html` держит `scrollbar-gutter: auto` ниже `1024 px` и `scrollbar-gutter: stable` на `>= 1024 px`. Новые произвольные hex/rgba литералы в компонентных CSS/TSX запрещены и проверяются `tests/unit/color-parity-contract.test.ts`.
- **Естественный скролл документа (`>= 1024 px`):** мобильная «телефонная труба» (`max-width: 480px; height: 100dvh; overflow: clip`) снимается на `>= 1024 px` (`max-width: none; height: auto; min-height: 100dvh; overflow: visible;` на `.kaida.kaida-app > .ph`, `overflow-y: visible;` на `main.body` / `form.body`).

### 2.2 Типографика и радиусы (инварианты §18.4 и `AG-1`)

- **Шрифт:** единый вариативный `Medeo Sans`; для всех цен, расстояний и счётчиков обязателен `font-variant-numeric: tabular-nums`.
- **Межстрочный интервал:** формула `line-height: calc(K * 1em + C px)` (`K = 1.1` для заголовков, `1.2` для строк UI и кнопок, `1.35` для многострочных абзацев); наследуемый `line-height: 1.5` на `body`.
- **Трекинг:** строго через токены `--track-display` (`-0.02em`), `--track-headline` (`-0.015em`), `--track-title` (`-0.01em`), `--track-body` (`0`), `--track-small` (`0.01em`), `--track-caps` (`0.06em`) — проверяется `tests/unit/type-tracking.test.ts`.
- **Радиусы:** `--radius-tag: 4px`, `--radius-control: 8px`, `--radius-card: 12px`, `--radius-sheet: 16px` — проверяется `tests/unit/shape-radii.test.ts`.
- **Sentence case** для заголовков таблиц и секций; `font-style: italic` сохраняется на экранных `H1` (решение PO `design-h1-italic`).

### 2.3 Модальные диалоги (`>= 1024 px`)

- Ниже `1024 px` `.sheet` остаётся bottom sheet у нижнего края экрана.
- На `>= 1024 px` `.sheet` (включая `AuthModal` через `.kaida-portal` и seller-шторки `NavAddSheet` / quick price) преобразуется в **центрированный модальный диалог**: `position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%)`, `max-width: 520px`, `border-radius: var(--radius-sheet)` (`16 px`), сплошная поверхность `var(--astap-surface)` (`#FFFFFF`), граница `1 px solid var(--astap-line)`, мягкая тень и скрытый мобильный `.grab`. Ловушка фокуса, `Escape` и возврат фокуса на инициатор сохраняются без изменений.

---

## 3. Breakpoints и сетки (`360 -> 2560 px`)

| Диапазон | Режим | Навигация | Контейнеры |
| --- | --- | --- | --- |
| `360–599 px` | Mobile (без изменений) | Bottom nav 4 / 5 | `100%`, 1 колонка, поля `16 px` |
| `600–1023 px` | Large Mobile / Tablet Bridge | Bottom nav 4 / 5 | До `720 px` по центру, поля `24 px` |
| `1024–1279 px` | Desktop Compact | Buyer Top Bar `56 px` · Seller Sidebar `204 px` | Buyer до `1360 px`, Seller до `1240 px`, внутренние поля `24 px` |
| `1280–1439 px` | Desktop Standard | Buyer Top Bar `56 px` · Seller Sidebar `232 px` | Buyer до `1360 px`, Seller до `1240 px`, поля `24–32 px` |
| `1440–1919 px` | Desktop Wide | Buyer Top Bar `56 px` · Seller Sidebar `232 px` | Top Bar inner `1440 px`, Buyer `1360 px`, Seller `1240 px` |
| `1920–2560 px` | Ultra-Wide Cap | Full-bleed фон шапки `#FFFFFF` | Жёсткий потолок: Buyer `1440 px`, Seller shell `1600 px` (`232 px` + `1240 px`), текст абзацев `<= 65ch` |

---

## 4. Контракты экранов (этапы реализации)

### Wave 1 (`D-Desk-1`): Shared Desktop Shell, Navigation & Tokens
- `globals.css`, `kaida-app.css`, `buyer-ui.tsx` + `buyer-nav.module.css`, `SellerNav.tsx` + `seller-screen.module.css`, RU/KK ключи навигации и данный стандарт.

### Wave 2 (`D-Desk-2`): Buyer Desktop Pages — 4/3-Column Marketplace Card Grid & Search Compare Mode
- **Главная (`/`)**: без hero-баннеров; сфокусированный поиск (`max-width: 680 px`), живые примеры запросов и компактные переходы.
- **Единая 4/3-колоночная сетка маркетплейса (`>= 1024 px`, режим по умолчанию `'grid'`):**
  - Контейнер `max-width: 1360 px` (`--desktop-buyer-max`), фиксированные треки `repeat(3, minmax(0, 1fr))` (`1024–1279 px`, `gap: 16 px`) и `repeat(4, minmax(0, 1fr))` (`>= 1280 px`, `gap: 18 px`). Фиксированные треки гарантируют, что 1–2 результата сохраняют естественную ширину карточки (`~315 px` на `1440 px`) и никогда не растягиваются.
  - **Вертикальная карточка маркетплейса:** поверхность `var(--astap-surface)` (`#FFFFFF`), рамка `1 px solid var(--astap-line)`, радиус `var(--radius-card)` (`12 px`), верхний медиа-слот `4:3` (`var(--bg-canvas)`) с фото или компактным знаком ASTAP и кнопкой «Сохранить» (`44 × 44 px`) в правом верхнем углу; ниже вертикальное тело (`12 px 14 px`): цена `tabular-nums` + опт, название товара (`15 px`, 2 строки), точка/рынок и продавец; свежесть (`clock`) визуально отделена от расстояния и тихой нижней полосы действий.
- **Выдача (`/?q=...`) — переключатель «Сетка / Сравнение» (`>= 1024 px` only):**
  - Поисковая строка (`max-width: 680 px`), полоса счётчика, `SortControl` и сегментированный переключатель вида `Сетка / Сравнение` (`Тор / Салыстыру`) в `.orderRow` (`role="group"`, `aria-pressed`, иконки `KaidaIcon` `grid` и `list`, зоны нажатия `>= 44 px`).
  - Режим по умолчанию — `'grid'` (SSR-безопасно без расхождения гидратации); выбор сохраняется в `sessionStorage` под ключом `astap:search-view-mode` (`'grid' | 'compare'`).
  - **Компактная таблица сравнения (`'compare'`, только `>= 1024 px`):** семантическая `<table>` внутри белого контейнера `var(--astap-surface)` (`1 px solid var(--astap-line)`, `border-radius: var(--radius-card)`, `overflow-x: auto`, `role="region"`, `tabindex="0"`), заголовки `<th scope="col">` в sentence case (RU/KK):
    1. `Товар` (`48 × 48 px` фото или компактный знак ASTAP + ссылка на `/offers/[id]` + фасовка при наличии);
    2. `Цена и опт` (`tabular-nums` цена/единица + `WholesaleLine`);
    3. `Точка и продавец` (название точки + рынок без дубля + адрес/продавец);
    4. `Актуальность` (честный `ConfirmationBadge` с иконкой часов);
    5. `Расстояние` (колонка показывается только при наличии реальных данных `distanceMeters`/`roadDistanceMeters`; при отсутствии у отдельной строки — тихий `—`, никогда не выдумывается);
    6. `Действия` (`44 × 44 px` кнопка «Сохранить» на общем `useFavourites` + переход `>` на карточку предложения).
  - На `< 1024 px` (включая `200%` zoom) переключатель и таблица скрыты через CSS (`@media (max-width: 1023px)`), всегда отображается неизменная мобильная раскладка карточек. Без выдуманных API-фильтров и метрик.
- **Рядом (`/nearby`)**: та же 4/3-колоночная сетка (включая одиночный результат в одном треке без растягивания) и центрированное geo-состояние (`max-width: 440 px`).
- **Сохранённое (`/favourites`) и Для вас (`/for-you`)**: та же 4/3-колоночная сетка вертикальных карточек (`max-width: 1360 px`); недоступные записи в Сохранённом держат ту же геометрию в приглушённой поверхности `var(--astap-sunken)`.
- **Витрина точки (`/points/[id]`)**: компактная шапка точки с контактами и маршрутом + 4/3-колоночная сетка вертикальных карточек товаров (`max-width: 1360 px`).
- **Предложение (`/offers/[id]`)**: 2-колоночный Master/Detail со sticky-панелью цены, точки, контактов и одного главного CTA «Построить маршрут».
- **Ещё и правовые (`/more`, `/privacy`, `/terms`)**: компактный типографический контейнер (`<= 68ch` для текстов).

### Wave 3 (`D-Desk-3`): Seller Desktop Workspace
- **Витрина (`/seller`)**: однострочный тулбар поиска и underline-вкладок точек, плотный строчный список товаров, существующая сводка интереса (`SellerFeedbackSummary`) без выдуманной аналитики.
- **Быстрый прайс-лист (`/seller/price-list`)**: табличный редактор цен (`tabular-nums`, клавиатурная навигация, подсветка и текстовый маркер изменений, sticky-панель сохранения).
- **Формы и точки (`/seller/offers/new`, `/seller/points`, `/seller/batch`)**: 2-колоночная форма со sticky предпросмотром (`CardPreview`), Master/Detail для точек.

---

## 5. Доступность, локализация RU/KK и 200% zoom

- **Зона нажатия:** все интерактивные элементы шапки, сайдбара и диалогов имеют минимальный размер `>= 44 × 44 px` и явный контур `:focus-visible`.
- **Языки RU и KK:** каждый новый ключ интерфейса добавляется одновременно в оба словаря (`buyer.ru.ts` / `buyer.kk.ts` или `seller.ru.ts` / `seller.kk.ts`) с 100% паритетом ключей (`tests/unit/ui-kk-parity.test.ts`, `tests/unit/perf-i18n-dictionaries.test.ts`). Постоянный переключатель языка в шапку не добавляется (§18.4 — язык остаётся в `Ещё`).
- **200% zoom и узкие экраны:** при масштабе `200%` на `1280 px` ширина CSS-вьюпорта составляет `640 px` (`< 1024 px`), что автоматически включает одноколоночную мобильную раскладку без горизонтального скролла и клиппинга текста.
- **Reduced motion:** при `prefers-reduced-motion: reduce` все переходы и анимации отключаются; в CSS переходах указываются явные свойства (никогда `transition: all`).
- **Честность продукта:** на desktop не вводятся корзина, оплата, доставка, внутренний чат, массовое «подтвердить всё» или выдуманные рейтинги и метрики.
