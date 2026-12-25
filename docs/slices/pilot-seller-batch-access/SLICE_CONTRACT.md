# PH5b (`pilot-seller-batch-access`) — Возврат навигационного доступа к пакетному добавлению карточек (`/seller/batch`) при выключенном AI-вводе — Slice Contract

- **Статус:** `CLOSED — v0.0.160-pilot-seller-batch-access (PR #368, merge 405bd67)`
- **База:** `main` @ `225d84c` (`v0.0.159-pilot-archive-tg-photos-oom`), ветка `slice/pilot-seller-batch-access`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH5b** (6 из 7) предпилотной очереди `PH1 → PH6` (решение PO 2026-12-20 #2: вернуть продавцам навигационный доступ к уже существующему не-AI пакетному созданию карточек `/seller/batch` при `SELLER_TEXT_INPUT=off`)
- **Покрываемые ID:** `O-PILOT`, `O-LAUNCH`, `S-INPUT-HUB`, `S-MANUAL-PRICE-LIST`
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / схему БД:**
  - **0 миграций БД, 0 изменений серверных API и бизнес-логики `/seller/batch`;**
  - **0 изменений `src/app/seller/kaida.css` и `src/app/seller/_components/SellerMore.tsx`** (решение PO `3A` из `S-MANUAL-PRICE-LIST` сохраняется: вкладка «Ещё» остаётся без дублирующего пункта);
  - **`+2` компактных ключа только в клиентском словаре кабинета продавца** (`src/i18n/dictionaries/seller.ru.ts`, `src/i18n/dictionaries/seller.kk.ts` — `0` байт в словарь покупателя);
  - **UI-срез mobile + русский (`PROJECT_RULES.md` §18.4–18.5):** обязательная проверка вёрстки и доступности на `360 px` и `320 px + 200%` размера текста.

---

## 1. Пользовательская задача

В закрытом пилоте AI-разбор текста выключен (`SELLER_TEXT_INPUT=off`). При закрытии `S-MANUAL-PRICE-LIST` (`v0.0.121`, решение PO `3A`) пункт «Добавить списком» убрали из вкладки «Ещё» (`/seller/more`), а новый «Быстрый прайс-лист» (`/seller/price-list`) в шторке `SourceSheet` предназначен только для обновления цен и наличия *уже опубликованных* карточек и не показывается на пустой витрине.

В результате новый продавец в закрытом пилоте (с `0` или несколькими товарами) остался без единой кнопки в интерфейсе, ведущей на уже работающий не-AI экран пакетного добавления новых карточек (`/seller/batch`), и был вынужден заводить весь стартовый ассортимент по одной карточке вручную.

Задача PH5b — вернуть «Добавить списком» в единую точку входа на главной витрине (`SourceSheet`) в режиме выключенного AI-ввода, не создавая дублирования с вкладкой «Ещё» и не мешая будущему включению AI-текста.

---

## 2. Объём работ (Scope)

### 2.1 Способ `'batch'` в единой точке входа на Витрине (`input-hub.ts`, `SellerShowcase.tsx`, `SellerTradingPoints.tsx`)
- В `src/app/seller/_components/input-hub.ts`:
  - расширить тип `SellerInputMethod`: `'manual' | 'batch' | 'text' | 'voice' | 'photo' | 'price-list'`;
  - в `availableSellerInputMethods(textInputEnabled, options)` добавить опцию `allowBatchCreate?: boolean`:
    - если `!textInputEnabled && options?.allowBatchCreate`, включать `'batch'` сразу после `'manual'` (перед `'price-list'`, если у продавца уже есть редактируемые товары);
    - если `textInputEnabled === true` (включён AI-ввод текста), `'batch'` в шторку **не** добавляется, чтобы не дублировать AI-список «Написать списком»;
  - `readLastSellerInputMethod` принимает значение `'batch'` (последний выбор продавца запоминается в `localStorage` под ключом `kaida_seller_input_method`, а при будущем включении AI-текста `orderSellerInputMethods` безопасно игнорирует `'batch'`, если его нет в `available`).
- В `src/app/seller/_components/SellerShowcase.tsx`:
  - передавать `allowBatchCreate: true` в `availableSellerInputMethods(...)` (зеркально витринному флагу `hasEditableOffers`);
  - в `SourceSheet` пробросить `batch: 'source-batch-input'` в `testIds`;
  - при выборе `method === 'batch'` переходить на `/seller/batch?back=%2Fseller`.
- В `src/app/seller/_components/SellerTradingPoints.tsx` (`InputMethodCards`):
  - поддержать отображение `method === 'batch'` в том же стиле карточек `frame.sourceCard` (`≥ 52 px`, иконка `list`, заголовок `t('source.batch')`, подпись `t('source.batchHint')`, метка «Ваш прошлый выбор» при повторе).
- Экраны конкретной точки (`SellerTradingPoints` `/seller/points` и `SellerPointProducts` `/seller/points/[id]/products`) **не** передают `allowBatchCreate` (так же, как не передают `hasEditableOffers`), сохраняя мгновенный однотапный переход в редактор карточки этой точки при `SELLER_TEXT_INPUT=off`.

### 2.2 Корректный возврат «Назад» со страницы `/seller/batch` (`src/app/seller/batch/page.tsx`)
- Заменить устаревший жёсткий возврат `onBack={() => router.push('/seller/more')}` на безопасный `safeSellerBack(searchParams.get('back'), '/seller')` (через `<Suspense>`-обёртку вокруг чтения `useSearchParams()`), чтобы нажатие «Назад» возвращало продавца на Витрину `/seller` (или на переданный безопасный путь под `/seller`), а не на `/seller/more`, где ссылки на пакетный ввод больше нет.

### 2.3 Ключи словаря кабинета продавца (`RU` + предварительный `KK`)
- В `src/i18n/dictionaries/seller.ru.ts`:
  - `'source.batch': 'Добавить списком'`
  - `'source.batchHint': 'Несколько новых карточек за один раз'`
- В `src/i18n/dictionaries/seller.kk.ts` (предварительный перевод, как в остальных seller-ключах):
  - `'source.batch': 'Тізіммен қосу'`
  - `'source.batchHint': 'Бірден бірнеше жаңа карточка'`
- Словарь покупателя (`buyer.ru.ts`, `buyer.kk.ts`) не изменяется (`0` лишних байт).

---

## 3. Вне границ slice (Explicit out of scope)

- Изменение вкладки «Ещё» (`/seller/more`) — пункт «Добавить списком» туда не возвращается (сохранено решение PO `3A`).
- Переделка формы `SellerBatchChangeSetCreate` или её серверных API (`POST /api/seller/change-sets/batch`).
- Изменение `src/app/seller/kaida.css` или каких-либо экранов покупателя.
- Добавление `'batch'` в шторку конкретной точки (`AddProductsSheet`).
- Контрольная чистая сборка Linux Docker и стресс-тест 4 ГБ контейнера — **PH6**.

---

## 4. Узкая ревизия закрытых contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Что сохраняется | Узкое изменение в PH5b |
|---|---|---|
| `S-INPUT-HUB` (`v0.0.116`) | Общая точка входа «Добавить или обновить товары», запоминание последнего способа, защита `safeSellerBack` от open-redirect, однотапный вход с экранов точки при 1 способе | На `/seller` при `SELLER_TEXT_INPUT=off` доступно `≥ 2` способа (`manual`, `batch`, а при наличии карточек также `price-list`), поэтому кнопка открывает `SourceSheet` вместо прямого перехода на `/seller?new=1` |
| `S-MANUAL-PRICE-LIST` (`v0.0.121`) | «Быстрый прайс-лист» (`/seller/price-list`) для обновления существующих карточек, отсутствие «Добавить списком» в `/seller/more` (решение `3A`) | Пакетное *создание* новых карточек (`/seller/batch`) возвращается в `SourceSheet` на `/seller` при выключенном AI-вводе; при включённом AI-тексте в шторке остаётся только AI-путь без дублирования |
| `E4 design-seller-new-card` (`v0.0.104`) / `E8 design-seller-more-batch-text` (`v0.0.108`) | Токены `seller-screen.module.css`, высота карточек способов `≥ 52 px`, отсутствие `kaida.css`-правок, вёрстка `/seller/batch` | Кнопка «Назад» на `/seller/batch` ведёт на `safeSellerBack(back, '/seller')` вместо `/seller/more` |

---

## 5. Ожидаемые модули и границы изменения

- `src/app/seller/_components/input-hub.ts`
- `src/app/seller/_components/SellerShowcase.tsx` (существующий `InputMethodCards` в `SellerTradingPoints.tsx` уже автоматически мапит `'batch'` на иконку `'list'` и ключи `source.batch` / `source.batchHint` без правок файла)
- `src/app/seller/batch/page.tsx`
- `src/i18n/dictionaries/seller.ru.ts`, `src/i18n/dictionaries/seller.kk.ts`
- Тесты: `tests/unit/input-hub.test.ts`, `tests/e2e/seller-input-hub.spec.ts`, `tests/e2e/seller-text-real-parser.spec.ts`, новый целевой E2E-тест `tests/e2e/pilot-seller-batch-access.spec.ts`.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH5b |
|---|---|---|
| `DB migration` | нет | Миграций БД нет |
| `public API` | нет | API-маршруты не меняются |
| `auth/security/privacy` | **да** (минимально) | Параметр `?back=` на `/seller/batch` проходит через существующий `safeSellerBack` (open-redirect guard: разрешены только относительные пути под `/seller`) |
| `concurrency/atomicity` | нет | Записи в БД не меняются |
| `data loss` | нет | Существующие формы и данные не затрагиваются |
| `external service` | нет | Внешние сервисы не используются |

---

## 7. Acceptance criteria

1. В пилотном режиме (`SELLER_TEXT_INPUT=off`, порт `3101`) у продавца на `/seller` (как с пустой витриной `0` карточек, так и с уже опубликованными товарами) нажатие «Добавить или обновить товары» открывает `SourceSheet`, где отображаются равные активные пункты **«Заполнить вручную»** (`source-manual-input`) и **«Добавить списком»** (`source-batch-input`), а при наличии опубликованных карточек — также **«Быстрый прайс-лист»** (`source-price-list`).
2. Выбор «Добавить списком» запоминается на устройстве (`kaida_seller_input_method = 'batch'`), переводит на `/seller/batch?back=%2Fseller`, а нажатие «Назад» возвращает продавца на `/seller`; при повторном открытии `SourceSheet` «Добавить списком» поднимается наверх с меткой «Ваш прошлый выбор».
3. При подстановке небезопасного `?back=https://evil.example` на `/seller/batch` кнопка «Назад» безопасно возвращает на `/seller`.
4. При включённом AI-тексте (`SELLER_TEXT_INPUT=fake`, порт `3100`) `SourceSheet` показывает «Написать списком» (`source-text-input`) и **не** показывает дублирующий пункт «Добавить списком» (`source-batch-input`).
5. Вкладка «Ещё» (`/seller/more`) по-прежнему **не** содержит пункт «Добавить списком» (0 совпадений); экраны точек `/seller/points` и `/seller/points/[id]/products` при `SELLER_TEXT_INPUT=off` по-прежнему открывают редактор карточки этой точки в 1 тап без шторки.
6. Визуальная и доступностная проверка mobile RU (`PROJECT_RULES.md` §18.4–18.5): на `360×780` и `320 px + 200%` размера текста шторка `SourceSheet` с пунктом «Добавить списком» и шапка `/seller/batch` не имеют горизонтального переполнения, наложения и обрезки текста, интерактивные строки `≥ 52 px`.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Unit (`Vitest`):** `tests/unit/input-hub.test.ts` (новые кейсы `allowBatchCreate: true` при `textInputEnabled = false` / `true`, с `hasEditableOffers = false` / `true`, чтение/сохранение `'batch'` в `localStorage` и безопасное игнорирование `'batch'` при включённом AI-тексте), `seller-voice-input.test.ts`, `seller-photo-input.test.ts`, `i18n` словарь-тесты.
- **E2E (`Playwright` на production build, порты `3100` и `3101`):**
  - `tests/e2e/pilot-seller-batch-access.spec.ts` (полный проход AC1–AC6 + автоматическая проверка геометрии и скриншоты `360 px` и `320 px + 200%`);
  - регрессия `tests/e2e/seller-input-hub.spec.ts`, `tests/e2e/seller-manual-price-list.spec.ts`, `tests/e2e/design-seller-new-card.spec.ts`, `tests/e2e/design-seller-more-batch-text.spec.ts`, `tests/e2e/s12-batch-seller-input.spec.ts`;
  - полный Branch CI (`KAIDA verify`, `CodeQL`, `Dependency review`).

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Поскольку срез добавляет видимый пункт «Добавить списком» в шторку выбора способа добавления товаров на Витрине, при завершении реализации агент выполняет автоматическую проверку mobile RU вёрстки на `360 px` и `320 px + 200%`, проверяет отсутствие обрезки и наложений, и прикладывает/передаёт PO краткий понятный отчёт (и при желании PO — скриншоты шторки).

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `225d84c`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | [`P2-05.2`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-05) («Выбираю способ, если есть выбор. При нескольких доступных способах выбираю…»), [`P2-06`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-06) (ручной ввод новых карточек), [`P2-11`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-11) (единое подтверждение публикации). Основание — явное решение PO от 2026-12-20 (#2: вернуть доступ к не-AI пакетному созданию карточек в закрытом пилоте) и строка `PH5b` в `EXECUTION_PLAN.md` §4.1а. |
| **Мнение автора** | **Согласен с картой пути и решением PO.** Размещение «Добавить списком» внутри `SourceSheet` на Витрине при `SELLER_TEXT_INPUT=off` точно следует принципу `P2-05.2`: один главный вход на Витрине показывает все реально доступные способы, не возвращая дубликат в «Ещё» и сохраняя прямой однотапный ввод на экранах конкретной точки, где доступен только 1 способ. |
| **Решение при расхождении** | Расхождение с более ранней заметкой в `S-MANUAL-PRICE-LIST` §2 («на пустой витрине при выключенном AI-тексте остаётся 1 способ и прямой вход без шторки») уже разрешено решением PO от 2026-12-20 (#2) и оформлено узкой ревизией в §4 этого контракта. |

---

## 11. Закрытие (`v0.0.160-pilot-seller-batch-access`)

- **PR:** `#368` (`slice/pilot-seller-batch-access`, финальный head `b1a3aea03e89798c3a90698ac15f1156b3f76c09`, `13` файлов) → влит в `main` коммитом **`405bd673980ed0d4ca787fd98261105a564019c8`** (`2026-12-25`).
- **Branch CI (`b1a3aea03e89798c3a90698ac15f1156b3f76c09`):** `KAIDA verify` (`51788322906` PR / `51788316635` push), `CodeQL` (`51788322955` / `160103887938`), `Dependency review` (`51788322891`) — все **PASS**.
- **Merged-`main` CI (`405bd673980ed0d4ca787fd98261105a564019c8`):** `KAIDA verify` (`51791930530`), `CodeQL` (`51791930451`) — все **PASS**.
- **Аннотированный чекпоинт-тег (`origin`):** `v0.0.160-pilot-seller-batch-access` (`8428fb1c103c329d93b7b393c7e5ba5bffc67e21 -> 405bd673980ed0d4ca787fd98261105a564019c8`).
- **KAIDA Controller:** Pre-PR `READY TO OPEN PR` (с независимым осмотром 4 2x-скриншотов `360 px` и `320 px + 200%`) → Pre-Merge `APPROVED FOR MERGE` → Post-Merge **`CHECKPOINT APPROVED`**.
- **Доставлено:** пункт «Добавить списком» (`/seller/batch?back=%2Fseller`) в шторке `SourceSheet` на Витрине при `SELLER_TEXT_INPUT=off` с запоминанием последнего выбора, безопасный `safeSellerBack` на кнопке «Назад» `/seller/batch`, сохранение чистой вкладки `/seller/more` (решение `3A`), однотапного входа с экранов точек и скрытия дублирующего пункта при включённом AI-тексте; `+2` ключа в `seller.ru.ts` / `seller.kk.ts` (`0` байт в словарь покупателя, `0` миграций БД, `0` правок `kaida.css`). Новой работы в PH5b нет.

