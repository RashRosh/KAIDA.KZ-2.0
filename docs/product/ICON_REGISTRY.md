# KAIDA — Единый реестр UI-иконок (`KaidaIcon`)

Единственный источник правды для всех линейных UI-иконок KAIDA: `src/app/_components/KaidaIcon.tsx`.
Компоненты `SearchIcon` (`src/app/(buyer)/_ui/SearchIcon.tsx`) и `SellerIcon` (`src/app/seller/_kaida/SellerIcon.tsx`) являются тонкими обёртками над `KaidaIcon` и не содержат дублирующих SVG-путей.

## 1. Стандарт геометрии и доступности

- **Сетка и штрих:** `viewBox="0 0 24 24"`, `stroke="currentColor"`, `strokeWidth="2"`, `strokeLinecap="round"`, `strokeLinejoin="round"`, `fill={filled ? 'currentColor' : 'none'}`.
- **Размеры отображения:** по умолчанию `size={24}`; допустимый рабочий диапазон в UI — `16–24 px` (для компактных статусных бейджей — `14–16 px`).
- **Интерактивная область:** любая кнопка/ссылка с иконкой обязана иметь зону нажатия **≥ 44 × 44 px** и видимый контур `:focus-visible`.
- **Доступность:** сам `<svg>` всегда помечен `aria-hidden="true"` и `focusable="false"`. Интерактивная обёртка (кнопка, ссылка) обязана иметь видимую подпись или локализованный `aria-label` (RU/KK).
- **Дисциплина без визуального шума:** не добавлять декоративные иконки ради украшения; каждая иконка несёт проверяемую семантическую роль.
- **Атрибуция и сохранённые брендовые ассеты:**
  - `aim` и `refresh` следуют QingIcon (Apache-2.0); `whatsapp` и `telegram` — Tabler Icons (MIT).
  - Фирменные знаки ASTAP (`BrandWordmark` / `BrandMark` в `src/app/_components/BrandMark.tsx`, совместимые обёртки `KaidaWordmark`, `KaidaMark`, `--kaida-mark-mask` / `i-logo`), официальные цветные знаки WhatsApp/Telegram в `ContactIcons` и PWA-иконки (`public/icons/*`) не заменяются линейными UI-иконками.
  - Все 53 legacy CSS-маски в `src/app/seller/kaida.css` и 2 дополнительные маски в `src/app/seller/kaida-app.css` сохраняются без изменений, чтобы динамические и немигрированные `.i-*` вызовы не ломались.

## 2. Устранённые расхождения между `SearchIcon` и `SellerIcon` (6 из 19 общих)

До унификации 19 общих имён между `SearchIcon` (27) и `SellerIcon` (37) содержали 6 расходящихся глифов. Теперь оба враппера рендерят идентичную разметку из `KaidaIcon`:

| Ключ | Было (`SearchIcon` vs `SellerIcon`) | Каноническая геометрия `KaidaIcon` |
| --- | --- | --- |
| `search` | `circle(11,11,7)` vs `circle(10.5,10.5,6.5)` | `circle(11,11,7)` + `M21 21l-4.5-4.5` |
| `check` | `M5 13l4 4L19 7` vs `M5 12l5 5 9-10` | `M5 13l4 4L19 7` |
| `left` | шеврон `M15 5l-7 7 7 7` vs стрелка `M19 12H5...` | `left` = шеврон `M15 5l-7 7 7 7`; для возврата «Назад» выделена явная стрелка `arrow-left` (`M19 12H5M11 6l-6 6 6 6`) |
| `right` | `M9 5l7 7-7 7` vs `M9 6l6 6-6 6` | `M9 5l7 7-7 7` (симметрично `left`) |
| `refresh` | QingIcon `System/refresh` vs упрощённая дуга | QingIcon `System/refresh` |
| `user` | `M4 21a8 8 0 0 1 16 0` vs `M4.5 21a7.5 7.5 0 0 1 15 0` | `circle(12,8,4)` + `M4 21a8 8 0 0 1 16 0` |

## 3. Обязательные семантические разграничения

- **`storefront` ≠ `pin`:** `storefront` (фасад павильона/лавки с козырьком) используется для торговых точек («Точки», «Продавцам», «Моя витрина»), `pin` — только для геокоординат на карте и раздела «Рядом».
- **`price-list` ≠ `layers` / `document` / `list`:** `price-list` (лист-прайс со строками цен) — для «Цены» (`/seller/price-list`); `layers` — пакетные операции; `document` — правовые документы («Условия использования»); `list` — текстовый список.
- **`archive-box` ≠ `clock`:** `archive-box` (архивная коробка с крышкой и прорезью) — для «Архив»; `clock` — для «Актуальность» и времени работы.
- **`flag` ≠ `alert`:** `flag` (флажок жалобы) — для «Жалобы покупателей» и кнопки жалобы; `alert` — только для системных предупреждений и ошибок.
- **`route` ≠ `telegram`:** `route` — путь A→B с двумя точками маршрута (строго отделён от бумажного самолётика `telegram`).
- **`pause` / `eyeOff` ≠ `power`:** для «Снять с витрины» используются `pause` или `eyeOff`, а не аппаратный символ питания `power`.
- **`document` вместо `scale` и `list`:** единая иконка для «Условия использования» у Покупателя и Продавца.
- **`arrow-left` ≠ `left`:** `arrow-left` — стрелка возврата «Назад» (например, в шапке `Bar`); `left` — шеврон влево (карусели, перелистывание).

## 4. Новые семантические иконки, добавленные в `KaidaIcon` и обёртки

В `KAIDA_ICON_NAMES`, `SEARCH_ICON_NAMES` и `SELLER_ICON_NAMES` добавлены новые семантические имена (11 новых ключей + продвижение `flag`, `globe`, `bell` в обе обёртки):

`storefront`, `price-list`, `archive-box`, `flag`, `document`, `switch-role`, `chart`, `sparkles`, `help-circle`, `globe`, `bell`, `download`, `message-circle`, `arrow-left`.

Алиасы в `KAIDA_ICON_ALIASES` (разрешаются через `resolveKaidaIconName`): `store → storefront`, `archive → archive-box`, `box → archive-box`, `eyeoff → eyeOff`, `eye-off → eyeOff`, `check-circle → checkCircle`, `chevron-left → left`, `chevron-right → right`, `chevron-down → down`, `arrow-right → arrow`, `bar-chart → chart`, `arrow-left-right → switch-role`, `msg → message-circle`, `locate → aim`, `scale → document`, `history → clock`, `send → telegram`.

## 5. Полный аудит 73 исторических и текущих ключей

Объединение всех исходных источников на базовом коммите: `SearchIcon` (27) ∪ `SellerIcon` (37) ∪ `kaida.css` (53) ∪ `kaida-app.css` (2 дополнительных: `eye`, `pencilpart`, плюс override `logo`) = **73 уникальных ключа**.

| # | Key | Source(s) | Canonical `KaidaIcon` | Status | Semantic role | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `aim` | `SearchIcon`, `SellerIcon` | `aim` | `migrated` | Определение геолокации | QingIcon `Map/crosshair-3` (Apache-2.0) |
| 2 | `alert` | `SearchIcon`, `SellerIcon`, `kaida.css` | `alert` | `migrated` | Системная ошибка / предупреждение | Строго отделена от `flag` |
| 3 | `archive` | `kaida.css` | `archive-box` | `alias` | Архив (legacy CSS mask) | 0 вызовов в JSX; alias → `archive-box`; маска сохранена в `kaida.css` |
| 4 | `arrow` | `SearchIcon` | `arrow` | `migrated` | Стрелка «вперёд / отправить» | Симметрична `arrow-left` |
| 5 | `bell` | `kaida.css` | `bell` | `migrated` | Уведомления (Push) | Добавлена в `KaidaIcon` и обе обёртки; `PushToggle.tsx` мигрируется в Wave 2 |
| 6 | `blocked` | `SearchIcon` | `blocked` | `migrated` | Недоступно / отключено | Раздел «Сохранённое» |
| 7 | `bolt` | `kaida.css` | — | `retained-legacy` | Молния (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 8 | `box` | `kaida.css` | `archive-box` | `alias` | Товарный блок / коробка | Используется в `SellerTextInputReview.tsx`; alias → `archive-box` |
| 9 | `calendar` | `SearchIcon` | `calendar` | `migrated` | Расписание работы по дням | Страница предложения и витрина точки |
| 10 | `camera` | `SellerIcon`, `kaida.css` | `camera` | `migrated` | Фотосъёмка / ввод прайса по фото | CSS-маска сохранена для `PhotoField.tsx` |
| 11 | `check` | `SearchIcon`, `SellerIcon`, `kaida.css` | `check` | `migrated` | Подтверждение / выбранный пункт | Унифицировано 1/6 расхождений (`M5 13l4 4L19 7`); `OperatorCatalog.tsx` переведён на `KaidaIcon` |
| 12 | `checkCircle` | `SellerIcon` | `checkCircle` | `migrated` | Статус «подтверждено / готово» | Актуальность, жалобы, архив, витрина; alias `check-circle` |
| 13 | `clock` | `SearchIcon`, `SellerIcon`, `kaida.css` | `clock` | `migrated` | Актуальность / время работы / ожидание | Строго отделена от `archive-box` |
| 14 | `close` | `SearchIcon`, `SellerIcon`, `kaida.css` | `close` | `migrated` | Закрыть / очистить | Модальные окна, шторки, очистка поля |
| 15 | `copy` | `kaida.css` | `copy` | `migrated` | Скопировать значение | Добавлена в `KaidaIcon`; маска сохранена для `PointDetailsFields.tsx` |
| 16 | `cover` | `kaida.css` | — | `retained-legacy` | Обложка (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 17 | `down` | `SearchIcon`, `SellerIcon`, `kaida.css` | `down` | `migrated` | Шеврон вниз | Симметричен `left` и `right`; alias `chevron-down` |
| 18 | `drag` | `kaida.css` | — | `retained-legacy` | Перетаскивание (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 19 | `external` | `SearchIcon`, `SellerIcon` | `external` | `migrated` | Внешняя ссылка | Поддержка, внешние карты |
| 20 | `eye` | `SellerIcon`, `kaida-app.css` | `eye` | `migrated` | Предпросмотр / видимость | Исключение `kaida-app.css` сохранено; унифицировано в `KaidaIcon` |
| 21 | `eyeOff` | `SellerIcon` | `eyeOff` | `migrated` | Скрыто с витрины | Предпочтительно вместо `power`; alias `eyeoff`, `eye-off` |
| 22 | `eyeoff` | `kaida.css` | `eyeOff` | `alias` | Скрыто (legacy lowercase mask) | `OperatorApp.tsx` переведён на `KaidaIcon name="eyeOff"`; маска сохранена в `kaida.css` |
| 23 | `filter` | `kaida.css` | `filter` | `migrated` | Фильтрация | Добавлена в `KaidaIcon`; маска сохранена в `kaida.css` |
| 24 | `flag` | `SearchIcon`, `kaida.css` | `flag` | `migrated` | Жалобы покупателей / пожаловаться | Строго отделена от `alert`; добавлена в `SellerIcon` |
| 25 | `globe` | `kaida.css` | `globe` | `migrated` | Переключатель языка | Добавлена в `KaidaIcon` и обе обёртки; `InlineLanguage.tsx` мигрируется в Wave 2 |
| 26 | `grid` | `SellerIcon` | `grid` | `migrated` | Витрина / карточки товаров | Нижняя навигация продавца «Витрина» |
| 27 | `heart` | `SearchIcon` | `heart` | `migrated` | Сохранить / «Сохранённое» | Поддерживает `filled={false}` (контур) и `filled={true}` (заливка) |
| 28 | `history` | `kaida.css` | `clock` | `alias` | История изменений (legacy CSS mask) | Используется в `CardEditor.tsx`; alias → `clock`; маска сохранена |
| 29 | `image` | `SellerIcon`, `kaida.css` | `image` | `migrated` | Фотография / изображение | Ввод по фото и подтверждение изменений |
| 30 | `info` | `kaida.css` | `info` | `migrated` | Информационная подсказка / бейдж | `OperatorApp.tsx` и `OperatorCatalog.tsx` переведены на `KaidaIcon`; для «Как работает KAIDA» используется `help-circle` |
| 31 | `layers` | `SellerIcon`, `kaida.css` | `layers` | `migrated` | Пакетные операции / слои | Строго отделена от `price-list` |
| 32 | `leaf` | `SearchIcon`, `SellerIcon` | `leaf` | `migrated` | Свежесть / сезонная отметка | Единый глиф в `KaidaIcon` |
| 33 | `left` | `SearchIcon`, `SellerIcon`, `kaida.css` | `left` | `migrated` | Шеврон влево | Унифицировано 2/6 расхождений (`M15 5l-7 7 7 7`); для кнопки «Назад» в `Bar` выделен `arrow-left` |
| 34 | `link` | `SellerIcon`, `kaida.css` | `link` | `migrated` | Ссылка / привязка к каталогу | `OperatorCatalog.tsx` переведён на `KaidaIcon`; используется в `SellerTradingPoints.tsx` |
| 35 | `list` | `SellerIcon` | `list` | `migrated` | Текстовый список | Строго отделена от `document` и `price-list` |
| 36 | `locate` | `kaida.css` | `aim` | `alias` | Геолокация (legacy CSS mask) | 0 вызовов в runtime; alias → `aim`; маска сохранена |
| 37 | `lock` | `kaida.css` | `lock` | `migrated` | Блокировка / приватность | Добавлена в `KaidaIcon`; маска сохранена |
| 38 | `logo` | `kaida.css`, `kaida-app.css` | — | `brand-preserved` | Фирменный знак ASTAP | Не UI-иконка: `BrandMark` / `BrandWordmark` (`src/app/_components/BrandMark.tsx`) + `--kaida-mark-mask` / `i-logo` (обёртки `KaidaMark`, `KaidaWordmark`) |
| 39 | `logout` | `SearchIcon`, `SellerIcon` | `logout` | `migrated` | Выход из аккаунта | Общая иконка для Buyer и Seller |
| 40 | `menu` | `kaida.css` | — | `retained-legacy` | Меню (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 41 | `mic` | `SellerIcon`, `kaida.css` | `mic` | `migrated` | Голосовой ввод | `SellerVoiceInput.tsx`, `VoiceReviewSource.tsx` |
| 42 | `more` | `SearchIcon`, `SellerIcon`, `kaida.css` | `more` | `migrated` | Вкладка «Ещё» | Нижняя навигация Buyer и Seller |
| 43 | `msg` | `kaida.css` | `message-circle` | `alias` | Сообщение / чат (legacy CSS mask) | 0 вызовов в runtime; alias → `message-circle`; маска сохранена |
| 44 | `offline` | `kaida.css` | — | `retained-legacy` | Нет сети (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 45 | `pause` | `SellerIcon` | `pause` | `migrated` | Пауза / снять с витрины | Строго отделена от `power`; предпочтительна для «Снять с витрины» |
| 46 | `pencil` | `SellerIcon`, `kaida.css` | `pencil` | `migrated` | Редактирование / ручной ввод | Карточки, точки, формы |
| 47 | `pencilpart` | `kaida-app.css` | — | `retained-legacy` | Частичное редактирование | Исключение PO 2026-10-09; используется в `SellerShowcase.tsx`; сохранено в `kaida-app.css` |
| 48 | `phone` | `SearchIcon`, `kaida.css` | `phone` | `migrated` | Телефонный звонок | Контакты точки и продавца |
| 49 | `pin` | `SearchIcon`, `SellerIcon`, `kaida.css` | `pin` | `migrated` | Координаты на карте / «Рядом» | Строго отделена от `storefront` |
| 50 | `play` | `SellerIcon`, `kaida.css` | `play` | `migrated` | Воспроизведение аудио | `VoiceReviewSource.tsx` |
| 51 | `plus` | `SellerIcon`, `kaida.css` | `plus` | `migrated` | Добавить товар / точку / фото | `OperatorCatalog.tsx` переведён на `KaidaIcon`; центральная кнопка «Добавить» в Wave 2 |
| 52 | `power` | `SellerIcon`, `kaida.css` | `power` | `migrated` | Аппаратное выключение (legacy) | Сохранена для обратной совместимости; не использовать для «Снять с витрины» (использовать `pause` / `eyeOff`) |
| 53 | `refresh` | `SearchIcon`, `SellerIcon`, `kaida.css` | `refresh` | `migrated` | Обновить / повторить | Унифицировано 3/6 расхождений (QingIcon `System/refresh`) |
| 54 | `right` | `SearchIcon`, `SellerIcon`, `kaida.css` | `right` | `migrated` | Шеврон вправо | Унифицировано 4/6 расхождений (`M9 5l7 7-7 7`) |
| 55 | `route` | `SearchIcon`, `SellerIcon`, `kaida.css` | `route` | `migrated` | Построение маршрута | Путь A→B с точками маршрута; строго отделена от `telegram` |
| 56 | `scale` | `kaida.css` | `document` | `alias` | Условия использования (legacy) | Заменяется на `document` в Wave 2; alias → `document`; маска сохранена |
| 57 | `search` | `SearchIcon`, `SellerIcon`, `kaida.css` | `search` | `migrated` | Поиск | Унифицировано 5/6 расхождений (`circle(11,11,7)`) |
| 58 | `send` | `kaida.css` | `telegram` | `alias` | Отправка / самолётик (legacy) | 0 вызовов в runtime; alias → `telegram`; маска сохранена |
| 59 | `share` | `SearchIcon` | `share` | `migrated` | Поделиться ссылкой | `ShareButton.tsx` |
| 60 | `shield` | `SellerIcon`, `kaida.css` | `shield` | `migrated` | Конфиденциальность / защита | Политика конфиденциальности |
| 61 | `sort` | `SearchIcon` | `sort` | `migrated` | Сортировка выдачи | `SortPopover.tsx` |
| 62 | `star` | `kaida.css` | — | `retained-legacy` | Звезда контурная | Динамический выбор обложки/подборки (`PhotoField.tsx`, `BuyerOfferView.tsx`); маска сохранена |
| 63 | `starf` | `kaida.css` | — | `retained-legacy` | Звезда заполненная | Активная обложка/подборка (`PhotoField.tsx`, `BuyerOfferView.tsx`); маска сохранена |
| 64 | `stop` | `SellerIcon`, `kaida.css` | `stop` | `migrated` | Стоп записи / воспроизведения | `SellerVoiceInput.tsx`, `VoiceReviewSource.tsx` |
| 65 | `store` | `kaida.css` | `storefront` | `alias` | Магазин / точка (legacy) | Динамический вызов в `AddressSuggestionInput.tsx`; alias → `storefront`; маска сохранена |
| 66 | `tag` | `SellerIcon` | `tag` | `migrated` | Ценник / ярлык | Карточки витрины |
| 67 | `telegram` | `SearchIcon`, `SellerIcon` | `telegram` | `migrated` | Канал Telegram | Tabler Icons (MIT); строго отделена от `route`; цветной знак в `ContactIcons` сохранён |
| 68 | `trash` | `kaida.css` | `trash` | `migrated` | Удалить | Добавлена в `KaidaIcon`; маска сохранена для `CardEditor.tsx` |
| 69 | `upload` | `kaida.css` | — | `retained-legacy` | Загрузка (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 70 | `user` | `SearchIcon`, `SellerIcon`, `kaida.css` | `user` | `migrated` | Профиль / аккаунт | Унифицировано 6/6 расхождений (`M4 21a8 8 0 0 1 16 0`) |
| 71 | `video` | `kaida.css` | — | `retained-legacy` | Видео (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 72 | `wave` | `kaida.css` | — | `retained-legacy` | Аудиоволна (legacy CSS mask) | 0 вызовов в runtime; маска сохранена в `kaida.css` |
| 73 | `whatsapp` | `SearchIcon`, `SellerIcon` | `whatsapp` | `migrated` | Канал WhatsApp | Tabler Icons (MIT); цветной знак в `ContactIcons` сохранён |
