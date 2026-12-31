# ASTAP — Desktop Design Standard (`>= 1024 px`)

**Статус:** утверждённый Product Owner стандарт для desktop-поверхностей (`>= 1024 px`). Дополняет [DESIGN_BASELINE.md](DESIGN_BASELINE.md), не изменяя mobile-интерфейс (`< 1024 px`) и обязательные границы [PROJECT_RULES.md](../PROJECT_RULES.md) (§18.2–§18.5).

**Концепция:** чистые поверхности `#FEFEFE`, структурный холст `#F6F5FA`, точный бренд ASTAP `#7E71B1`, единый вариативный шрифт `Medeo Sans` и единый реестр линейных иконок `KaidaIcon` ([ICON_REGISTRY.md](ICON_REGISTRY.md)). Ноль декоративных hero-баннеров, ноль градиентов и фоновой дымки на desktop, ноль выдуманных метрик, ноль «карточек внутри карточек».

---

## 1. Навигационная архитектура (`>= 1024 px`)

### 1.1 Покупатель (Buyer) — Full-Bleed Sticky Top Bar (`56 px`)

- **Зачем Top Bar:** покупатель решает короткую задачу сравнения цен и точек по городу. Однострочная шапка сохраняет всю ширину экрана под поиск, сортировку и выдачу.
- **WCAG 2.4.3 Tab-порядок:** `<BuyerNav>` рендерится в DOM **до** основного контента страницы (`<BuyerTopBar>` перед `{top}` и `{children}` в `BuyerScreen`). Ниже `1024 px` мобильная нижняя панель визуально закрепляется внизу flex-колонки `.ph` через `order: 99`, сохраняя мобильную геометрию без изменений.
- **Структура одной строки (`height: 56 px`, `position: sticky; top: 0; z-index: 30`, фон `#FEFEFE`, нижняя граница `1 px solid #E4E0EE`, внутренний контейнер `max-width: 1440 px`):**
  - Слева: фирменный логотип **ASTAP** (`BrandWordmark`, `height: 22px`, ссылка на `/`).
  - Рядом: строго 4 однострочных пункта основной навигации (`Поиск`, `Рядом`, `Сохранённое`, `Ещё`) с сохранением маршрутов, `aria-current="page"` и `aria-label="Основная навигация"`.
  - Справа: спокойная кнопка перехода роли `Кабинет продавца` (`/seller`, локализована RU/KK).
- **Zero double header:** на главной покупателя (`/`) мобильная шапка, содержащая только логотип, скрывается на `>= 1024 px`. Остальные заголовки страниц и поисковые формы рендерятся на чистом холсте `#F6F5FA` без второй белой/стеклянной полосы.

### 1.2 Продавец (Seller) — Левый Sticky Workspace Sidebar (`232 px` / `204 px`)

- **Зачем Sidebar:** кабинет продавца — рабочий инструмент с плотными таблицами цен, списками товаров и формами. Постоянная левая колонка отдаёт рабочей зоне всю вертикальную высоту экрана.
- **Сетка оболочки:** на `>= 1024 px` экран с `<Nav>` перестраивается в CSS Grid:
  - `1024–1279 px`: `204px minmax(0, 1fr)`;
  - `>= 1280 px`: `var(--desktop-sidebar-w, 232px) minmax(0, 1fr)`;
  - максимальная ширина оболочки: `1600px` по центру, рабочая область до `var(--desktop-seller-max, 1240px)`.
- **Структура сайдбара (`position: sticky; top: 0; height: 100dvh; background: #FEFEFE; border-right: 1px solid #E4E0EE`):**
  - Верх: знак **ASTAP** (`BrandMark` с вариантом `tile`, `28×28`, радиус `6 px`) + подпись `ASTAP` / `Кабинет`.
  - Главный CTA: кнопка `+ Добавить товар` (`data-testid="nav-add-product"`, фон `#635599`, hover `#524585`).
  - Разделы в точном порядке маршрутов: `Витрина` (`/seller`), `Цены` (`/seller/price-list`), `Точки` (`/seller/points`), `Ещё` (`/seller/more`).
  - Низ сайдбара (закреплён через `margin-top: auto`): явный переключатель роли `Режим покупателя` (`href="/"`, иконка `switch-role`, с поддержкой dirty-navigation guard при несохранённых правках).
- **Обратная совместимость `< 1024 px`:** ниже `1024 px` сохраняется 5-пунктовая мобильная нижняя панель без каких-либо изменений.

---

## 2. Токены цвета, поверхностей, контейнеров, типографики и радиусов

### 2.1 Desktop-токены (`src/app/globals.css`)

```css
:root {
  /* Brand & action (WCAG AA >= 4.5:1) */
  --astap-brand: #7E71B1;
  --astap-action: #635599;
  --astap-action-hover: #524585;
  --astap-action-soft: #F3F1FA;
  --astap-action-border: #CFC8E6;

  /* Crisp desktop surfaces (solid, zero gradient haze) */
  --astap-canvas: #F6F5FA;
  --astap-surface: #FEFEFE;
  --astap-sunken: #EFEDF6;

  /* Borders (control >= 3:1 WCAG 1.4.11) */
  --astap-line: #E4E0EE;
  --astap-line-strong: #CDC7DC;
  --astap-line-control: #938BAE;

  /* Desktop layout geometry */
  --desktop-buyer-max: 1360px;
  --desktop-buyer-wide: 1440px;
  --desktop-seller-max: 1240px;
  --desktop-sidebar-w: 232px;
  --desktop-topbar-h: 56px;
}
```

- **Гигиена холста и скроллбара:** `body` использует сплошной фон `var(--astap-canvas)` (`#F6F5FA`), устраняя кремовые полосы по краям. `html` держит `scrollbar-gutter: auto` ниже `1024 px` и `scrollbar-gutter: stable` на `>= 1024 px`.
- **Естественный скролл документа (`>= 1024 px`):** мобильная «телефонная труба» (`max-width: 480px; height: 100dvh; overflow: clip`) снимается на `>= 1024 px` (`max-width: none; height: auto; min-height: 100dvh; overflow: visible;` на `.kaida.kaida-app > .ph`, `overflow-y: visible;` на `main.body` / `form.body`).

### 2.2 Типографика и радиусы (инварианты §18.4 и `AG-1`)

- **Шрифт:** единый вариативный `Medeo Sans`; для всех цен, расстояний и счётчиков обязателен `font-variant-numeric: tabular-nums`.
- **Межстрочный интервал:** формула `line-height: calc(K * 1em + C px)` (`K = 1.1` для заголовков, `1.2` для строк UI и кнопок, `1.35` для многострочных абзацев); наследуемый `line-height: 1.5` на `body`.
- **Трекинг:** строго через токены `--track-display` (`-0.02em`), `--track-headline` (`-0.015em`), `--track-title` (`-0.01em`), `--track-body` (`0`), `--track-small` (`0.01em`), `--track-caps` (`0.06em`) — проверяется `tests/unit/type-tracking.test.ts`.
- **Радиусы:** `--radius-tag: 4px`, `--radius-control: 8px`, `--radius-card: 12px`, `--radius-sheet: 16px` — проверяется `tests/unit/shape-radii.test.ts`.
- **Sentence case** для заголовков таблиц и секций; `font-style: italic` сохраняется на экранных `H1` (решение PO `design-h1-italic`).

### 2.3 Модальные диалоги (`>= 1024 px`)

- Ниже `1024 px` `.sheet` остаётся bottom sheet у нижнего края экрана.
- На `>= 1024 px` `.sheet` (включая `AuthModal` через `.kaida-portal` и seller-шторки `NavAddSheet` / quick price) преобразуется в **центрированный модальный диалог**: `position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%)`, `max-width: 520px`, `border-radius: var(--radius-sheet)` (`16 px`), сплошная поверхность `#FEFEFE`, граница `1 px solid #E4E0EE`, мягкая тень и скрытый мобильный `.grab`. Ловушка фокуса, `Escape` и возврат фокуса на инициатор сохраняются без изменений.

---

## 3. Breakpoints и сетки (`360 -> 2560 px`)

| Диапазон | Режим | Навигация | Контейнеры |
| --- | --- | --- | --- |
| `360–599 px` | Mobile (без изменений) | Bottom nav 4 / 5 | `100%`, 1 колонка, поля `16 px` |
| `600–1023 px` | Large Mobile / Tablet Bridge | Bottom nav 4 / 5 | До `720 px` по центру, поля `24 px` |
| `1024–1279 px` | Desktop Compact | Buyer Top Bar `56 px` · Seller Sidebar `204 px` | Buyer до `1360 px`, Seller до `1240 px`, внутренние поля `24 px` |
| `1280–1439 px` | Desktop Standard | Buyer Top Bar `56 px` · Seller Sidebar `232 px` | Buyer до `1360 px`, Seller до `1240 px`, поля `24–32 px` |
| `1440–1919 px` | Desktop Wide | Buyer Top Bar `56 px` · Seller Sidebar `232 px` | Top Bar inner `1440 px`, Buyer `1360 px`, Seller `1240 px` |
| `1920–2560 px` | Ultra-Wide Cap | Full-bleed фон шапки `#FEFEFE` | Жёсткий потолок: Buyer `1440 px`, Seller shell `1600 px` (`232 px` + `1240 px`), текст абзацев `<= 65ch` |

---

## 4. Контракты экранов (этапы реализации)

### Wave 1 (`D-Desk-1`): Shared Desktop Shell, Navigation & Tokens
- `globals.css`, `kaida-app.css`, `buyer-ui.tsx` + `buyer-nav.module.css`, `SellerNav.tsx` + `seller-screen.module.css`, RU/KK ключи навигации и данный стандарт.

### Wave 2 (`D-Desk-2`): Buyer Desktop Pages
- **Главная (`/`)**: без hero-баннеров; сфокусированный поиск (`max-width: 680 px`), живые примеры запросов и компактные переходы.
- **Выдача (`/?q=...`)**: 2 колонки — левая sticky-панель существующей сортировки (`240 px`, без выдуманных API-фильтров) + плотный список строк-карточек.
- **Рядом (`/nearby`)**: 2–3-колоночная сетка карточек и компактное geo-состояние (`max-width: 440 px`, без растянутой кнопки); встроенная карта возможна только отдельным решением без обязательных платных SaaS (§10.1).
- **Предложение (`/offers/[id]`) и Витрина точки (`/points/[id]`)**: 2-колоночный Master/Detail со sticky-панелью цены, точки, контактов и одного главного CTA «Построить маршрут»; сетка 2–3 колонок на витрине точки.
- **Сохранённое, Для вас, Ещё, Правовые**: адаптивные 2-колоночные/типографические контейнеры (`<= 68ch` для текстов `/privacy` и `/terms`).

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
