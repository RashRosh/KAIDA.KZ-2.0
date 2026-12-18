# Закрытие остатка гонки F-1 (`insertRemoval` ↔ создание предложения продавца) — Slice Contract

**Статус:** `CLOSED — 2026-12-18 (PR #343, v0.0.146-concurrency-f1-lock)`

**Base:** `main` `df817f5` (после закрытия Шага 3, `D1.1` и хвоста 1 `login-hydration-fix`, чекпоинт `v0.0.145-login-hydration-fix`).

**Контекст:** Этап 2, технический хвост 2 (`docs/agents/CURRENT_STATE.md`). Продолжение аудита одновременных изменений [`O-CONCURRENCY-AUDIT`](../concurrency-audit/SLICE_CONTRACT.md) (PR #338, `v0.0.144-concurrency-audit`). В отчёте [`docs/reviews/CONCURRENCY_AUDIT_2026-12-17.md`](../../reviews/CONCURRENCY_AUDIT_2026-12-17.md) (раздел «F-1», строки 115–117) зафиксирован незакрытый малый остаток:

> «Остаток (не закрыт, малый): предложение, транзакция которого началась в доли миллисекунды между записью снятия и его коммитом, по-прежнему считается сделанным после снятия. Полное закрытие требует, чтобы создание предложения брало блокировку карточки и ставило время под ней; это шире D-1 = A, поэтому не сделано.»

## 1. User task

Продавец редактирует карточку или обновляет цены (в редакторе карточки, в прайс-листе, по одиночному изменению или из текстового разбора) в ту же миллисекунду, когда оператор снимает эту карточку с витрины (напрямую или по решению жалобы). Предложение, запущенное до фиксации снятия оператором, ни при каком перекрытии транзакций в PostgreSQL не может быть принято за повторную публикацию после снятия и не может вернуть снятую карточку покупателям. При этом законная повторная публикация («Исправить и опубликовать снова» после видимого снятия) и параллельная работа других путей (жалобы, избранное, подтверждение актуальности и его отмена) продолжают работать без взаимных блокировок (`deadlock`).

Видимый интерфейс, тексты, публичный API и схема БД не меняются.

## 2. Причина остатка F-1 (evidence, `main` `df817f5`)

1. В `confirmSellerChangeSet` (`src/modules/seller-input/application/confirm-seller-change-set.ts:234-245`) правило `operator-post-check` различает «предложение до снятия» (отклонить с `OfferChangedError`) и «предложение после снятия» (очистить снятие, `republished`) только для действий `create_offer` и `update_offer` на существующем `cardId` (`republishedCards`) сравнением `changeSet.createdAt <= removal.removedAt`.
   - Действия `activate_offer`, `reconfirm_offer` и `undo_reconfirm_offer` отклоняются через `CardRemovedByOperatorError` при любом активном снятии независимо от времени; `deactivate_offer` никогда не очищает снятие.
2. После PR #338 оба пути снятия оператором — `removeCard` (`operator-post-check.ts:164`) и `resolveReport` (`offer-reports.ts:172`) — сначала берут блокировку карточки `lockCards(tx, [cardId])`, а затем `insertRemoval` (`moderation.repository.ts:58`) записывает `removed_at = clock_timestamp()`.
3. Однако между выполнением `insertRemoval` и коммитом транзакции снятия (во время триггера `0038` `sync_offers_operator_removed_from_removals` → `lock_card_removal_state` → `UPDATE offers`, записи `UPDATE offer_reports` в `resolveReport` или фиксации WAL) снятие ещё **не видно** другим транзакциям (`READ COMMITTED`).
4. Большинство путей создания предложения по существующей карточке сейчас **не берут `lockCards(tx, cardIds)`** до чтения/блокировки `offers` и записи `seller_change_sets`:
   - `updateCardChangeSet` (`src/modules/seller-input/application/card-change-sets.ts:139`) — сразу вызывает `lockCardOffers` (`offers FOR UPDATE`) без `lockCards`;
   - `createOfferManagementChangeSet` (`src/modules/seller-input/application/create-offer-management-change-set.ts:113`) — вызывает `perOfferUpdateCardFields` → `lockCardOffers` без `lockCards`;
   - `createBatchSellerChangeSet` (`src/modules/seller-input/application/create-batch-seller-change-set.ts:222`) — перебирает элементы в порядке запроса без `lockCards` (для `update_offer` блокирует `offers` в произвольном порядке карточек);
   - `proposeTextPrices` (`src/modules/seller-text-input/application/apply-seller-text-input.ts:803`) — вызывает `createPriceUpdateChangeSet` без `lockCards`;
   - `proposeTextUnified` (`src/modules/seller-text-input/application/apply-seller-text-input.ts:866`) — берёт `lockCards` на строке 955 только после `selectHeldTargets` и не проверяет появление нового снятия за время ожидания блокировки;
   - `pointPriceChangeSet` (`card-change-sets.ts:232`) — уже берёт `lockCards` до `findActiveRemovals` и `lockCardOffers` и отклоняет снятую карточку (`OfferChangedError`).
5. В результате, если транзакция создания предложения `T_prop` стартует после `clock_timestamp()` внутри `insertRemoval`, но до `COMMIT` транзакции снятия `T_op`, на путях без `lockCards` она не ждёт `T_op`, читает состояние карточки **до снятия**, коммитится раньше `T_op` и получает `created_at > removed_at`. При последующем подтверждении `T_prop` ошибочно очищает снятие.
6. Дополнительно: вызов `lockCardOffers` (`offers FOR UPDATE`) без предварительного `lockCards` нарушает инвариант `src/modules/moderation/infrastructure/card-lock.ts:4` («All card confirmation/removal/return/report decisions take this lock BEFORE Offer locks»), а в пакетных путях с несколькими карточками создаёт риск взаимной блокировки при встречном порядке карточек.

## 3. Границы (Scope и Out of scope)

### Входит в slice

1. Введение единой защищённой блокировки карточек (`lockCards` + проверка неизменности активных снятий до/после получения блокировки) на **всех** путях создания предложения по существующим карточкам, которые могут породить `update_offer` или `create_offer` в существующей карточке:
   - `updateCardChangeSet` (редактор карточки, «Изменить во всех точках» и «Исправить и опубликовать снова»);
   - `createOfferManagementChangeSet` (S5 одиночное изменение / `S-QUICK-PRICE-TOGGLE` / `S-MANUAL-PRICE-LIST` при `N = 1`);
   - `createBatchSellerChangeSet` (S12 пакетное изменение / `S-MANUAL-PRICE-LIST` при `N >= 2`);
   - `proposeTextPrices` (отдельное предложение цены/возврата из текстового разбора);
   - `proposeTextUnified` (единое предложение смешанного текстового разбора);
   - `pointPriceChangeSet` (уже держит `lockCards` и запрещает любую снятую карточку; проверяется на полное соответствие).
2. Гарантия корректного HTTP-маппинга `OfferChangedError → 409 OFFER_CHANGED` на маршрутах `POST /api/seller/offers/[id]/change-sets` и `POST /api/seller/change-sets/batch` (на `/api/seller/cards/[cardId]/change-sets`, `/api/seller/offers/[id]/price-change-sets` и маршрутах текстового разбора маппинг в `409` уже существует).
3. Детерминированные integration-тесты на PostgreSQL 18 (два/три соединения, явная синхронизация через блокировки БД без `sleep`):
   - воспроизведение окна между `insertRemoval` (`clock_timestamp()`) и `COMMIT` транзакции снятия (через удержание `kaida:card-removal` триггера `0038`) для `updateCardChangeSet`, `createOfferManagementChangeSet`, `createBatchSellerChangeSet` и текстового предложения;
   - проверка отсутствия `deadlock` (`40P01`) под конкуренцией многокарточных пакетов, снятия оператором, подтверждения, жалобы и отмены подтверждения актуальности;
   - адаптация существующего теста F-1 в `tests/integration/concurrency-audit.test.ts` (где `updateProposal` ранее не ждал `lockCards`, а теперь корректно встаёт в очередь на `lockCards` и получает отказ).

### Не входит в slice (Out of scope)

- Миграции БД, изменение схемы таблиц, колонок, индексов или триггеров (`drizzle/**` не меняется).
- Изменение UI, CSS, текстов, ключей локализации (`src/i18n/**`), структуры JSON-ответов или входных схем API.
- Изменение путей создания принципиально новых карточек (`createCardChangeSet`, `createSellerChangeSet`, `proposeTextDraftsPublish`), где для каждой карточки генерируется новый `randomUUID()` `cardId` и снятия существовать не может.
- Изменение `reconfirmCards`, `undoReconfirmations` и `proposeTextAvailability`: их действия (`reconfirm_offer`, `undo_reconfirm_offer`, `deactivate_offer`) никогда не очищают снятие оператором (для `reconfirm`/`undo` `confirmSellerChangeSet` всегда возвращает `CardRemovedByOperatorError` независимо от `createdAt`, а `deactivate_offer` не входит в `republishedCards`), и их текущая схема блокировок (после исправления F-2) не образует цикла с `lockCards`.
- Введение в клиентский API отдельного токена «редактор видел снятие» для защиты от сценария, когда продавец открыл форму до снятия, а нажал «Сохранить» уже **после** полного коммита снятия оператором (это отдельная продуктовая/API-задача, не относящаяся к остатку гонки F-1).
- Добавление `tear` или любых зависимостей в `package.json` / CI.

## 4. Точное техническое решение и доказательство отсутствия deadlock

### 4.1 Общий механизм закрытия окна F-1

Выделяется компактный общий хелпер (например, `lockCardsForProposal(tx, cardIds)` рядом с `card-lock.ts` или в `seller-input/application`), который для непустого списка существующих `cardIds`:

1. **До получения `lockCards`** (в том же `READ COMMITTED`-снимке до блокировки) читает текущие активные снятия: `removedBefore = await findActiveRemovals(tx, cardIds)`.
2. **Берёт `await lockCards(tx, cardIds)`** — дедупликация и сортировка `cardIds` по возрастанию (`pg_advisory_xact_lock(hashtextextended('moderation-card:' || id, 0))`), **строго до любых row-locks в `offers`**.
3. **После получения `lockCards`** повторно читает активные снятия: `removedAfter = await findActiveRemovals(tx, cardIds)`.
   - Если для любой затронутой карточки появилось новое или сменилось активное снятие (`removedAfter.has(cardId)` и `removedBefore.get(cardId)?.id !== removedAfter.get(cardId)!.id`), немедленно выбрасывается **`OfferChangedError`** (в текстовых путях существующий `catch` преобразует его в `TextPriceChangedError`, HTTP 409).
4. **Перечитывание и блокировка `offers`** (`lockCardOffers` / `findOwnedOfferForManagement`) и проверка `revision` / `status` / `findActiveRemovals` выполняются **строго после** шага 2–3, поэтому решение опирается на актуальное состояние под блокировкой карточки.
5. **Время создания `seller_change_sets.created_at`:** сохраняется `now()` (`transaction_timestamp()` в PostgreSQL, всегда `<= clock_timestamp()`), при условии что `createChangeSet` вызывается **под удерживаемым `lockCards(tx, cardIds)`**.

### 4.2 Разбор всех возможных чередований `T_op` (снятие) и `T_prop` (предложение)

Пусть `T_op` (`removeCard` / `resolveReport`) держит `lockCards(C)` и пишет `removed_at = clock_timestamp()`.

| Сценарий | Что происходит с новым механизмом | Итог |
|---|---|---|
| **1. `T_prop` первым взял `lockCards(C)`, `T_op` ждёт** | `T_prop` создаёт `ChangeSet` (`created_at = now() <= T_prop.commit`) и коммитится. Только затем `T_op` получает `lockCards(C)` и пишет `removed_at = clock_timestamp() > T_prop.commit >= created_at`. | `created_at < removed_at` ⇒ при подтверждении `OfferChangedError`, снятие не очищается. |
| **2. `T_prop` стартовал в окне между `insertRemoval` и `COMMIT` транзакции `T_op`** (главный остаток F-1) | `removedBefore` пуст (под `READ COMMITTED` снятие `T_op` ещё не закоммичено). `T_prop` блокируется на `lockCards(C)` и не может завершиться до коммита `T_op`. После коммита `T_op` `T_prop` просыпается, `removedAfter` содержит новое снятие `R1` (`undefined !== R1`). | `T_prop` немедленно отклоняется с `OfferChangedError` (предложение даже не создаётся). |
| **3. Оба ждали чужую `lockCards(C)`, `T_op` прошёл первым** (сценарий F-1 в `concurrency-audit.test.ts`) | `removedBefore` у `T_prop` пуст; `T_op` коммитит `R1`; `T_prop` просыпается и видит `undefined !== R1` (а также `T_prop.now() < T_op.removed_at`). | `T_prop` немедленно отклоняется с `OfferChangedError` (двойная защита). |
| **4. ОС приостановила `T_prop` после `BEGIN` до чтения `removedBefore`, а `T_op` за это время выполнил `insertRemoval` и закоммитился** | `removedBefore` уже видит `R1`, но `T_prop.now()` (момент `BEGIN`) `< T_op.removed_at` (`clock_timestamp()`). | При подтверждении `created_at <= removed_at` ⇒ `OfferChangedError`, снятие не очищается. |
| **5. Законное «Исправить и опубликовать снова» после видимого снятия `R1`** | `T_op` закоммитился до открытия/отправки формы. `removedBefore.get(C).id === R1 === removedAfter.get(C).id`; `T_prop.now() > T_op.commit > R1.removed_at`. | Предложение создаётся и при подтверждении штатно очищает `R1` (`republished`). |
| **6. Карточка была снята (`R1`), восстановлена и повторно снята (`R2`) пока `T_prop` ждал `lockCards`** | `removedBefore.get(C)?.id` (`R1` или `undefined`) `!== R2`. | `T_prop` отклоняется с `OfferChangedError`. |

**Почему именно `now()` в `createChangeSet` (а не замена на `clock_timestamp()`):**
- Во всех сценариях `1` и `5` `now()` и `clock_timestamp()` дают одинаковый результат, так как `T_prop` и `T_op` не пересекаются под `lockCards`.
- В сценарии `4` (задержка процесса после `BEGIN`) и в случае ожидания сторонней блокировки (`seller_text_submissions`) `now()` строго безопаснее: предложение, начатое до снятия, никогда не получит метку времени после снятия, тогда как `clock_timestamp()` мог бы сдвинуть метку вперёд и ошибочно очистить снятие.
- А окно между `insertRemoval` и `COMMIT` (`T_op.removed_at < T_prop.now() < T_op.commit`, сценарий `2`) гарантированно закрывается проверкой `removedBefore !== removedAfter` вокруг `lockCards` (с одной лишь заменой на `clock_timestamp()` сценарий `2` остался бы открытым, потому что после пробуждения на `lockCards` и `now()`, и `clock_timestamp()` были бы `> removed_at`).

### 4.3 Изменения по путям создания предложений

1. **`updateCardChangeSet` (`src/modules/seller-input/application/card-change-sets.ts`):**
   - После `requireSeller` выполнить `lockCardsForProposal(tx, [cardId])`, затем `lockCardOffers(tx, cardId, seller.id)` и остальную существующую логику.
2. **`pointPriceChangeSet` (`src/modules/seller-input/application/card-change-sets.ts`):**
   - Уже вызывает `lockCards(tx, [cardId])` и сразу отклоняет любое активное снятие (`if ((await findActiveRemovals(tx, [cardId])).has(cardId)) throw new OfferChangedError()`). Порядок блокировок (`lockCards` → `lockCardOffers`) уже канонический; правок поведения не требуется.
3. **`createOfferManagementChangeSet` (`src/modules/seller-input/application/create-offer-management-change-set.ts`):**
   - Выполнить лёгкий предварительный поиск `cardId` (`findOwnedOfferForManagement`), взять `lockCardsForProposal(tx, [initial.cardId])`, затем повторно прочитать актуальный `offer = await findOwnedOfferForManagement(tx, offerId, seller.id)` под блокировкой карточки (на случай параллельной правки во время ожидания) и продолжить штатную подготовку (`perOfferUpdateCardFields` → `lockCardOffers` теперь всегда строго после `lockCards`).
4. **`createBatchSellerChangeSet` (`src/modules/seller-input/application/create-batch-seller-change-set.ts`):**
   - Собрать `cardId` всех management-элементов (`action !== 'create_offer'`) предварительным чтением (без row-lock), взять `lockCardsForProposal(tx, cardIds)` **один раз в отсортированном порядке по всем затронутым карточкам**, затем выполнить цикл `prepareItem` (все `lockCardOffers` внутри `perOfferUpdateCardFields` теперь защищены уже взятым `lockCards` на все карточки пакета).
5. **`proposeTextPrices` (`src/modules/seller-text-input/application/apply-seller-text-input.ts`):**
   - После `selectHeldTargets` (и внутри уже удерживаемой блокировки строки `seller_text_submissions`) вызвать `lockCardsForProposal(tx, [...targets.values()].map(({ cardId }) => cardId))` (обёрнув `OfferChangedError` в существующий `TextPriceChangedError`), затем `createPriceUpdateChangeSet` в отсортированном порядке `offerId`.
6. **`proposeTextUnified` (`src/modules/seller-text-input/application/apply-seller-text-input.ts`):**
   - Заменить прямой вызов `await lockCards(tx, [...heldTargets.values()].map(({ cardId }) => cardId))` на `lockCardsForProposal(tx, [...heldTargets.values()].map(({ cardId }) => cardId))` (с маппингом `OfferChangedError` в `TextPriceChangedError`), чтобы появление снятия за время ожидания блокировки также отклонялось.
7. **HTTP-маршруты (`src/app/api/seller/offers/[id]/change-sets/route.ts`, `src/app/api/seller/change-sets/batch/route.ts`):**
   - Добавить `error instanceof OfferChangedError` в существующий блок `409` рядом с `CardRemovedByOperatorError`, чтобы конфликт возвращал `409 OFFER_CHANGED`, а не `503`.

### 4.4 Канонический глобальный порядок блокировок (доказательство отсутствия deadlock)

Все транзакции в системе, затрагивающие карточки, строго соблюдают единую иерархию уровней (ни одна транзакция не запрашивает уровень `i`, удерживая уровень `j > i`, а внутри каждого уровня наборы идентификаторов сортируются по возрастанию):

| Уровень | Ресурс / блокировка | Кто берёт |
|---|---|---|
| **1** | Блокировка актора / отправки / черновиков: `users FOR NO KEY UPDATE`, `favourites-owner:${userId}`, `seller_text_submissions FOR UPDATE` (`ORDER BY seller_id, request_id`), `seller_change_sets FOR UPDATE` (`ORDER BY id`), `seller_change_items FOR UPDATE` (`ORDER BY id`), `offer_drafts FOR UPDATE` (`ORDER BY id`) | `submitReport`, `submitVisitOutcome`, `manage-favourites`, `confirmSellerChangeSet`, `purgeExpiredSubmissions`, `proposeText*`, `undoReconfirmations` |
| **2** | **`lockCards(tx, cardIds)`** — `pg_advisory_xact_lock(hashtextextended('moderation-card:' \|\| id, 0))` в порядке возрастания `cardId` | **Все пути предложений по существующим карточкам** (`updateCardChangeSet`, `pointPriceChangeSet`, `createOfferManagementChangeSet`, `createBatchSellerChangeSet`, `proposeTextPrices`, `proposeTextUnified`) + `confirmSellerChangeSet`, `removeCard`, `restoreCard`, `loadReportContext`, `submitReport`, `loadReport`, `resolveReport`, `submitVisitOutcome`, `manage-favourites`, `operator-catalog` |
| **3** | `offer_reports FOR UPDATE` | `resolveReport` |
| **4** | `offers FOR UPDATE` / `FOR SHARE` (`ORDER BY id`) | `lockCardOffers`, `lockOfferById`, `contextOf`, `manage-favourites`, `confirmSellerChangeSet`, `reconfirmCards`, `undoReconfirmations` |
| **5** | `locations FOR SHARE` (`ORDER BY id`) | `contextOf`, `manage-favourites` |
| **6** | `offer_card_removals FOR UPDATE` (`ORDER BY cardId`) | `lockActiveRemovals` в `confirmSellerChangeSet` |
| **7** | `lock_card_removal_state(cardId)` (`kaida:card-removal`) в триггерах `0038` | Триггеры БД на `offers` и `offer_card_removals` |

**Проверка совместимости с F-2 и всеми путями:**
- `proposeTextPrices` и `proposeTextUnified`: `seller_text_submissions` (уровень 1) → `offer_drafts` (уровень 1) → `lockCards` (уровень 2) → `offers` (уровень 4). Совпадает с `confirmSellerChangeSet` один в один.
- `updateCardChangeSet`, `pointPriceChangeSet`, `createOfferManagementChangeSet`, `createBatchSellerChangeSet`: `lockCards` (уровень 2, все карточки пакета в отсортированном порядке) → `offers` (уровень 4). Два встречных пакета `[A, B]` и `[B, A]` сериализуются на уровне 2 и не могут образовать deadlock.
- `removeCard` / `restoreCard`: `lockCards` (уровень 2) → триггер `0038` (`kaida:card-removal` уровень 7 → `UPDATE offers`). Так как все пути предложений теперь берут уровень 2 до уровня 4, встречной блокировки `offers ↔ lockCards` возникнуть не может.
- `reconfirmCards` / `undoReconfirmations`: не берут уровень 2 внутри своей первой транзакции (`offers` блокируются по `ORDER BY id`, как закреплено в F-2), поэтому не могут образовать цикл с уровнем 2; их вторая транзакция (`confirmSellerChangeSet`) идёт строго по уровням `1 → 2 → 4 → 6 → 7`.

## 5. Затрагиваемые закрытые контракты (поведение сохраняется без ревизии)

Ревизия закрытых контрактов по `PROJECT_RULES.md` §4 **не требуется** — все продуктовые обещания, схемы, тексты и маршруты сохраняются полностью:

- `S5-offer-management`: одиночная правка/выключение/включение и защита `revision` сохраняются; конфликт с параллельным снятием оператором возвращает существующий `409 OFFER_CHANGED`.
- `S12-batch-seller-input`: пакетное создание предложений атомарно; добавлена защита от гонки со снятием и от deadlock при встречном порядке карточек.
- `S-TEXT-UNIFIED-CONFIRM` и `text-price-update`: единый и отдельный текстовые пути сохраняют идемпотентность, маппинг в `TextPriceChangedError` (409) и сброс автовыбора для изменившейся строки.
- `S-QUICK-PRICE-TOGGLE`: `pointPriceChangeSet` и 1-тап «Закончился» с отменой сохраняют поведение без изменений.
- `S-MANUAL-PRICE-LIST`: прайс-лист поверх `S5`/`S12` сохраняет защиту от снятых карточек без изменений.
- `operator-post-check` и `buyer-offer-reports`: снятие оператором и «Исправить и опубликовать снова» работают по контракту; окно F-1 полностью закрыто.
- `O-CONCURRENCY-AUDIT` (Шаг 3.4): инварианты 1–8 и исправление F-2 сохраняются полностью; закрывается остаток F-1, явно оставленный вне `D-1 = A` в отчёте аудита.

## 6. Ожидаемые границы изменения

- `src/modules/moderation/infrastructure/card-lock.ts` (или новый компактный модуль-хелпер рядом / в `src/modules/seller-input/application/`) — `lockCardsForProposal`.
- `src/modules/seller-input/application/card-change-sets.ts` — `updateCardChangeSet`.
- `src/modules/seller-input/application/create-offer-management-change-set.ts` — `createOfferManagementChangeSet`.
- `src/modules/seller-input/application/create-batch-seller-change-set.ts` — `createBatchSellerChangeSet`.
- `src/modules/seller-text-input/application/apply-seller-text-input.ts` — `proposeTextPrices`, `proposeTextUnified`.
- `src/app/api/seller/offers/[id]/change-sets/route.ts` и `src/app/api/seller/change-sets/batch/route.ts` — маппинг `OfferChangedError → 409`.
- `tests/integration/concurrency-audit.test.ts` — обновление теста F-1 под ожидание `lockCards` + новые детерминированные тесты окна `[insertRemoval, COMMIT]` и отсутствия deadlock.

Изменений в `drizzle/**`, `src/i18n/**`, `src/app/**/page.tsx`, клиентских компонентах, CSS, `package.json` и `.github/workflows/*` не требуется.

## 7. Risk flags (`PROJECT_RULES.md` §5)

- **Concurrency / atomicity:** ДА (основная суть slice) — риск новой взаимной блокировки (`40P01`) при добавлении `lockCards` на пути создания предложений; снимается строгой проверкой глобальной иерархии блокировок (§4.4) и тестами конкуренции на PostgreSQL 18.
- **DB migration:** НЕТ.
- **Public API:** НЕТ (существующий код `409 OFFER_CHANGED` уже является штатным конфликтом seller-input и теперь корректно возвращается вместо `503` на двух маршрутах при этой гонке).
- **Auth / security / privacy:** НЕТ.
- **Data loss:** НЕТ.
- **External service:** НЕТ.

## 8. Acceptance criteria

1. В детерминированном integration-тесте на PostgreSQL 18, где `removeCard` удерживается строго **после** записи `removed_at = clock_timestamp()` и **до** `COMMIT` (через блокировку `kaida:card-removal`), одновременное создание предложения (`updateCardChangeSet`, `createOfferManagementChangeSet`, `createBatchSellerChangeSet`, `proposeTextPrices`, `proposeTextUnified`) **ждёт** `lockCards` и после коммита снятия отклоняется (`OfferChangedError` / `TextPriceChangedError`), не создавая предложения, способного очистить снятие; `offer_card_removals.cleared_at` остаётся `NULL`, `offers.is_operator_removed = true`.
2. Если `T_prop` успел взять `lockCards` и закоммититься до `removeCard`, `confirmSellerChangeSet` по-прежнему отклоняет его с `OfferChangedError` и не очищает снятие.
3. Законная повторная публикация («Исправить и опубликовать снова» через `updateCardChangeSet` + `confirmSellerChangeSet`, запущенная **после** коммита `removeCard`) по-прежнему успешно очищает снятие и возвращает карточку покупателям (`republished`).
4. Параллельные многокарточные пакеты `createBatchSellerChangeSet` с противоположным порядком карточек (`[A, B]` и `[B, A]`), а также конкуренция `updateCardChangeSet` / `createOfferManagementChangeSet` / `proposeTextUnified` с `removeCard`, `resolveReport`, `submitReport` и `undoReconfirmations` завершаются без `deadlock detected` (`40P01`).
5. Все новые и обновлённые тесты в `tests/integration/concurrency-audit.test.ts` проходят детерминированно (20 прогонов подряд без флейков).
6. Все существующие integration-тесты (`operator-post-check`, `buyer-offer-reports`, `seller-change-set-concurrency`, `seller-offer-management-concurrency`, `s12-batch-concurrency`, `seller-price-list-activate-price`, `text-price-update`, `text-unified-confirm`, `text-switch-on`, `offer-actuality`, `actuality-words`, `perf-search-geo` и полный `pnpm test:integration`) проходят без ослабления ассертов.
7. Схема БД (`drizzle/**`), UI, CSS, тексты (`src/i18n/**`) и `package.json` не изменены.
8. Полный `KAIDA verify` (branch CI на финальном head) и независимая проверка KAIDA Controller — PASS.

## 9. План проверки (Verification seams)

| Seam | Уровень | Что проверяет |
|---|---|---|
| Окно между `insertRemoval` (`clock_timestamp()`) и `COMMIT` ↔ `updateCardChangeSet` / `createOfferManagementChangeSet` / `createBatchSellerChangeSet` / `proposeTextPrices` / `proposeTextUnified` | integration (PostgreSQL 18, 2–3 соединения, блокировка `kaida:card-removal` без `sleep`) | `T_prop` ждёт `lockCards`, видит новое снятие и отклоняется; снятие не очищается |
| Обратный порядок (`T_prop` до `T_op`) и законный republish после коммита `T_op` | integration (PostgreSQL 18) | Предложение до снятия устаревает (`OfferChangedError`), предложение после снятия очищает снятие (`republished`) |
| Конкуренция без deadlock: встречные пакеты `[A, B]` ↔ `[B, A]`, правка ↔ снятие ↔ жалоба ↔ отмена актуальности (F-2) | integration (PostgreSQL 18, 2–3 соединения) | Отсутствие `40P01` и соблюдение глобального порядка блокировок |
| HTTP-маппинг `409 OFFER_CHANGED` на `/api/seller/offers/[id]/change-sets` и `/api/seller/change-sets/batch` | integration | При гонке со снятием возвращается `409`, а не `503` |
| Полный регресс | `pnpm test:integration`, `pnpm lint`, `pnpm typecheck`, branch CI `KAIDA verify`, KAIDA Controller | Отсутствие регрессий по всей системе |

## 10. Manual acceptance

Технический внутренний slice без изменений UI, текстов и API. Отдельного нового ручного сценария не требуется; при желании PO достаточно штатной проверки: снятая оператором карточка по-прежнему не возвращается старой правкой, а после «Исправить и опубликовать снова» возвращается на витрину как `снова после снятия`.

## 11. Сверка с CJM (`PROJECT_RULES.md` §3.1)

| Что записать | Содержание |
|---|---|
| Шаги и основание | [P2-08](../../product/CUSTOMER_JOURNEY_MAP.md#p2-08) (`P2-08.2`, `P2-08.3` операции по существующим карточкам из текстового списка, конфликт при параллельном изменении вместо тихой перезаписи), [P2-11](../../product/CUSTOMER_JOURNEY_MAP.md#p2-11) (`P2-11.3` явное подтверждение Change Set с защитой от конфликтов и частичных изменений), [P2-12](../../product/CUSTOMER_JOURNEY_MAP.md#p2-12) (`P2-12.1`, `P2-12.3` пост-проверка, статус «Снято оператором», исправление и повторное подтверждение), [P2-13](../../product/CUSTOMER_JOURNEY_MAP.md#p2-13) (`P2-13.1`–`P2-13.3` изменение цены/наличия с перечитыванием актуальной версии при параллельной правке и отдельными правилами для снятых модератором карточек), [P2-14](../../product/CUSTOMER_JOURNEY_MAP.md#p2-14) (`P2-14.2` снятые карточки не возвращаются обходными действиями), [X-03](../../product/CUSTOMER_JOURNEY_MAP.md#x-03) (`X-03.2`, `X-03.3` снятие всей карточки по жалобе и повторная публикация только через общее подтверждение после исправления). На `main` `df817f5`: пути реализованы закрытыми контрактами `S5`, `S12`, `operator-post-check`, `buyer-offer-reports`, `text-price-update`, `S-TEXT-UNIFIED-CONFIRM`, `S-QUICK-PRICE-TOGGLE`, `S-MANUAL-PRICE-LIST`, `O-CONCURRENCY-AUDIT`; остаётся описанное в отчёте аудита субмиллисекундное окно F-1. Slice закрывает это окно на уровне БД, не меняя шаги пути. |
| Мнение автора | **Согласен.** Все затронутые шаги CJM сохраняются полностью; закрытие остатка F-1 усиливает выполнение `P2-12.3`, `P2-13.3` и `X-03.2`–`X-03.3` при одновременных действиях продавца и оператора (проверяется критериями 1–6). |
| Решение при расхождении | Расхождений с CJM нет; решения PO об отступлении не требуется. |

## 12. Открытые решения для PO

**Продуктовых развилок и дополнительных решений не требуется** — это чистая внутренняя защита конкурентности в PostgreSQL без миграций БД, без изменений UI, текстов, публичного API и поведения закрытых контрактов. Просим PO утвердить контракт для перехода к реализации.

## 13. Закрытие

- **Статус:** `CLOSED` (2026-12-18, Этап 2, технический хвост 2).
- **PR:** #343 (`slice/concurrency-f1-lock`), final head `22dc442066d2c782f2aed7563cd8bccb87a0b769` (`22dc442`), merge commit `e2a37573d07570c7dd5d7312ed39ebccc987c5a1` (`e2a3757`).
- **Branch CI & проверка:** полный integration suite 586/586 PASS на PostgreSQL 18; детерминированные тесты окна F-1 и отсутствия deadlock в `tests/integration/concurrency-audit.test.ts` — 20/20 прогонов подряд без флейков; независимая проверка KAIDA Controller — PASS; все branch CI checks PR #343 PASS.
- **Merged-main CI:** `KAIDA verify` `50348255622` PASS; `CodeQL` `50348255778` PASS.
- **Annotated checkpoint tag:** `v0.0.146-concurrency-f1-lock` (на `e2a37573d07570c7dd5d7312ed39ebccc987c5a1`).
- **Итог:** остаток гонки F-1 (`insertRemoval` ↔ создание предложения продавца) полностью закрыт через `lockCardsForProposal(tx, cardIds)` на всех путях предложений по существующим карточкам с сохранением канонического порядка блокировок и HTTP-маппингом `OfferChangedError → 409 OFFER_CHANGED`; 0 миграций БД и 0 изменений UI/текстов/пакетов. Работы в этом slice больше нет.
