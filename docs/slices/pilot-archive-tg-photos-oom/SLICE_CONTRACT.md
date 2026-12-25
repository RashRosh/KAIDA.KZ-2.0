# PH5 (`pilot-archive-tg-photos-oom`) — Освобождение лимита фотографий без нарушения бэкапа R2, защита памяти сервера при загрузке тяжёлых фото, фоновое продление контакта Telegram и скрытие удалённых архивных карточек в списках оператора и жалоб — Slice Contract

- **Статус:** `CLOSED — v0.0.159-pilot-archive-tg-photos-oom (PR #367, merge 225d84c)`
- **База:** `main` @ `91e21ad` (`v0.0.158-pilot-api-abuse-hardening`), ветка `slice/pilot-archive-tg-photos-oom`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH5** из предпилотной очереди `PH1 → PH6` (решения PO 2026-12-20)
- **Покрываемые ID и находки аудита:** `O-PILOT`, `S-ARCHIVE`, `S-TG-CONTACT`, `offer-photos`, `O-LIMITS` (накопление брошенных/заменённых фото до блокировки лимита `50` фото; риск нехватки оперативной памяти на сервере `4 ГБ RAM` при одновременной загрузке нескольких тяжёлых фото с телефона; пропадание кнопки Telegram у покупателей через `30 дней`, если продавец не заходит в настройки точки; попадание мягко удалённых архивных карточек в 5 запросов оператора и списка жалоб после `S-ARCHIVE`)
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / схему БД:** **0 изменений макетов, CSS (`kaida.css` не трогается) и клиентских словарей (`0` новых ключей в `ru`/`kk`); 1 аддитивная миграция БД `0045` (`photos.released_at timestamptz NULL` + индекс); файлы в `PHOTO_STORAGE_DIR` не удаляются и не изменяются (инвариант R2 полностью сохранён)**

---

## 1. Единая задача slice

Устранить четыре продуктово-эксплуатационные проблемы, способные сломать работу продавцов и стабильность 4-гигабайтного пилотного сервера в первые недели работы:
1. перестать навсегда блокировать продавцу загрузку фотографий из-за лимита `50` неприкреплённых фото при удалении из формы, замене фото на карточке, удалении черновика или брошенных попытках — не трогая при этом файлы на диске (чтобы ежедневный онлайн-бэкап R2 оставался 100% консистентным);
2. защитить сервер с `4 ГБ RAM` от аварийного завершения по нехватке памяти при параллельной загрузке нескольких 50-мегапиксельных фотографий;
3. автоматически в фоне обновлять свежесть привязанного Telegram-контакта продавца при его обычном входе в кабинет, чтобы кнопка Telegram не исчезала у покупателей через `30 дней`;
4. исключить мягко удалённые архивные карточки (`offers.deleted_at IS NOT NULL`) из 5 оставшихся запросов оператора и списка жалоб, сохранив при этом просмотр уже существующих исторических жалоб и их фотографий.

---

## 2. Объём работ (Scope)

### 2.1 Безопасное освобождение квоты 50 фото без нарушения инварианта R2 (миграция `0045`)
- **Строгий инвариант R2 (`docs/slices/backup-restore/SLICE_CONTRACT.md`):** файлы в `PHOTO_STORAGE_DIR` и строки в `photos` **никогда не удаляются и не перезаписываются**. Освобождение квоты происходит исключительно логически в PostgreSQL.
- **Аддитивная миграция `drizzle/migrations/0045_photo_quota_release.sql`** (и обновление `src/modules/media/db/photos.table.ts`, `drizzle/migrations/meta/_journal.json`):
  - колонка `photos.released_at timestamptz NULL` (существующие строки остаются `NULL`);
  - частичный индекс `photos (owner_user_id, created_at) WHERE released_at IS NULL` для быстрого подсчёта квоты и суточного лимита загрузок.
- **Точное определение неприкреплённых фото в `countUnattachedPhotos` (`src/modules/media/infrastructure/photos.repository.ts`):**
  - считать только фото владельца, которые **одновременно**:
    1. не освобождены (`released_at IS NULL`);
    2. не прикреплены к действующей карточке (`NOT EXISTS offer_photos`);
    3. не участвовали в подтверждённых публикациях/правках (`NOT EXISTS seller_change_item_photos JOIN seller_change_sets WHERE status = 'confirmed'`) — это закрывает утечку квоты при замене старых фотографий на опубликованных карточках;
    4. загружены не старше `24 часов` (`created_at >= now - 24h`) либо на них сейчас ссылается живой черновик (`offer_drafts`) или ожидающий подтверждения ChangeSet (`pending` `seller_change_item_photos`) — это автоматически освобождает квоту от брошенных/забытых загрузок старше суток, сохраняя защиту от потери фото в сохранённых черновиках.
- **Защита диска от злоупотреблений при свободном сбросе квоты (`src/modules/media/config/photo-limits.ts`, `upload-photo.ts`):**
  - добавить скользящий суточный предел `PHOTO_MAX_UPLOADS_PER_OWNER_24H = 200` (подсчёт всех загрузок владельца за последние `24 часа` независимо от `released_at`); при превышении возвращать существующий код `PHOTO_UNATTACHED_LIMIT` (`409`, `0` новых i18n-ключей), не позволяя забить диск бесконечным циклом «загрузил 50 → удалил → загрузил ещё 50».
- **Явное освобождение при удалении в редакторе и черновиках:**
  - добавить маршрут `DELETE /api/seller/photos/[id]` (`src/app/api/seller/photos/[id]/route.ts`: проверка `sameOrigin`, `resolveCurrentUser`, `isPilotSellerAllowed`, валидация UUID): выставляет `photos.released_at = now` только если фото принадлежит этому пользователю и **не** привязано к `offer_photos`, `offer_report_photos`, `offer_drafts` или `pending`/`confirmed` `seller_change_item_photos` (идемпотентный ответ `200 { released: boolean }`);
  - в `PhotoField.tsx`: при нажатии `×` на фото, загруженном в текущей сессии редактирования (ещё не сохранённом в карточке/черновике), отправлять фоновый `DELETE /api/seller/photos/[id]` (не блокируя UI и не мешая отмене редактирования уже опубликованной карточки);
  - в `src/modules/offers/drafts/offer-drafts.ts`: при удалении черновика (`DELETE /api/seller/drafts/[id]`) или замене его списка фото мягко помечать `released_at = now` для фото этого черновика, которые больше нигде не используются;
  - в `src/modules/media/infrastructure/photos.repository.ts` (`findPhotosOwnedBy`, используемом `assertPhotosOwnedBy` и `offer-drafts.ts`): не позволять прикреплять к новым черновикам/ChangeSet фото с `released_at IS NOT NULL`.

### 2.2 Защита памяти Sharp от OOM на 4 ГБ RAM при параллельной загрузке тяжёлых фото
- В `src/modules/media/processing/process-photo.ts`:
  - на старте модуля настроить `sharp.cache(false)` и `sharp.concurrency(1)`, чтобы `libvips` не раздувал буферный кэш и пулы потоков внутри контейнера `app` на `4 ГБ RAM`;
  - ввести ограниченный FIFO-семафор обработки изображений (`PHOTO_PROCESS_MAX_CONCURRENT = 2`, максимальная длина очереди `PHOTO_PROCESS_MAX_QUEUE = 12`; при переполнении очереди возвращать `503 PHOTO_PROCESSOR_BUSY` с заголовком `Retry-After: 2`, чтобы при пике не копить десятки буферов в памяти);
  - заменить двойной декод полного исходного файла (`encode(1600)` + `encode(480)` из исходного 50 МП буфера) на **однократный декод** до `display`-размера в сырой пиксельный буфер (`.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true })` ≈ `5.7–10.2 МБ`), после чего из этого компактного сырого буфера кодировать `display` (1600 px WebP `quality: 82`) и `thumb` (480 px WebP `quality: 82`) — без двойного сжатия с потерями, с полным удалением EXIF/GPS, с тем же результатом по размерам и ориентации и со снижением пикового RSS на ~46% на 50 МП изображениях.

### 2.3 Фоновое автопродление свежести `S-TG-CONTACT` при обычном входе продавца в кабинет
- В `src/modules/sellers/telegram-contact/telegram-contact.repository.ts` и `telegram-contact.application.ts`:
  - добавить `scheduleBackgroundTelegramContactRefresh(sellerId, dependencies)`:
    1. если бот не настроен (`resolveTelegramContactBot()` === `null`, т.е. `OTP_DELIVERY_MODE !== 'telegram'`), выходить немедленно за `0` обращений к БД и `0` сетевых вызовов;
    2. атомарно захватывать право на фоновую проверку одним запросом `UPDATE seller_telegram_contacts SET updated_at = $now WHERE seller_id = $sellerId AND username_checked_at < $staleBefore AND updated_at < $minIntervalBefore RETURNING ...` (защита от дублирования `getChat` при параллельных запросах вкладок);
    3. при успешном захвате вызывать существующий `checkUsername(...)` (таймаут `5 с`, обновление `username_checked_at` и `locations.telegram_username` в одной транзакции, ошибки сети тихо проглатываются без падения ответа кабинета).
- В `src/app/api/seller/me/route.ts`:
  - при наличии кабинета `seller` планировать фоновый вызов через Next.js `after(() => scheduleBackgroundTelegramContactRefresh(seller.id))`, чтобы `GET /api/seller/me` отвечал с `0 мс` дополнительной задержки и не зависел от доступности Telegram API, но при каждом обычном визите продавца на витрину/в кабинет (раз в 24 ч) срок годности его кнопки Telegram (`30 дней`) продлевался автоматически.

### 2.4 Исключение мягко удалённых карточек (`offers.deleted_at IS NULL`) в 5 запросах оператора и жалоб
- Проверить и добавить `deleted_at IS NULL` в 5 оставшихся местах после `S-ARCHIVE` (`v0.0.154`):
  1. `src/modules/moderation/infrastructure/moderation.repository.ts` — `freeTitleCards` (вкладка оператора «Вне каталога» не должна считать и показывать полностью удалённые архивные карточки) и `feedEvents` (лента новых/обновлённых карточек оператора не должна предлагать на модерацию карточки, у которых не осталось ни одной неудалённой строки `offers`);
  2. `src/modules/moderation/infrastructure/moderation.repository.ts` — `listCardOffers` и `findSellerOfCard` (оператор видит только неудалённые точки карточки; если удалены все точки, карточка не возвращается как активная);
  3. `src/modules/moderation/infrastructure/operator-catalog.repository.ts` — `findCardCatalogLink` и `setCardProduct` (привязка к каталогу не должна считать удалённую карточку живой и не должна обновлять `deleted_at IS NOT NULL` строки);
  4. `src/modules/moderation/application/offer-reports.ts` (`cardOfOffer`, `contextOf`, `allPhotos`) и `src/modules/moderation/application/visit-outcomes.ts` (`allPhotos`) — запретить подачу новых жалоб/исходов на удалённые строки `offers` и не подмешивать удалённые точки в снимок `contextOf`; **обязательно сохранить просмотр исторической жалобы:** `loadReport` ловит `NOT_FOUND` от `contextOf` для удалённой карточки и возвращает `current: null` (что уже штатно отображается в `OperatorReports.tsx` и сохраняет зелёным `tests/integration/seller-archive.test.ts` + доступ к `readReportPhoto`);
  5. `src/modules/seller-rating/application/seller-complaints.ts` — `listSellerComplaints`: в `LEFT JOIN offers off` добавить `AND off.deleted_at IS NULL`, чтобы для удалённой карточки поле `cardId` возвращалось как `null` и в списке жалоб продавца не отображалась битая ссылка перехода в редактор удалённой карточки.

---

## 3. Вне границ slice (Explicit out of scope)

- Физическое удаление файлов фото из `PHOTO_STORAGE_DIR` (требует отдельного пересмотра R2 `S-PHOTO-CLEANUP`).
- Возврат навигационного доступа к `/seller/batch` при `SELLER_TEXT_INPUT=off` — **PH5b**.
- Контрольная чистая сборка Linux Docker и стресс-тест 5×50 МП в реальном лимите 4 ГБ контейнера — **PH6**.
- Любые изменения внешнего вида экранов, `kaida.css` и клиентских словарей `src/i18n/**`.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Влияние в PH5 и соблюдение §4 |
|---|---|
| `backup-restore` (`R2`, `v0.0.64`) | Инвариант неизменяемости файлов в `PHOTO_STORAGE_DIR` соблюдён на 100%: ни один файл и ни одна строка `photos` не удаляются. |
| `offer-photos` (`v0.0.34`) и `perf-photos` (`v0.0.142`) | Сохранены лимит `50` активных неприкреплённых фото, размеры `1600`/`480 px`, WebP `82`, удаление EXIF/GPS и приватность черновиков; добавляется логическое освобождение квоты, суточный потолок `200` загрузок и защита памяти Sharp. Upgrade-тесты `perf-photos.test.ts` и `seller-archive-migration-upgrade.test.ts` учитывают новую nullable-колонку `photos.released_at`. |
| `seller-tg-contact` (`S-TG-CONTACT`, `v0.0.153`) | Сохраняется правило `30 дней` скрытия без проверки и интервал `24 ч` / `1 мин`; добавляется неблокирующий фоновый запуск той же проверки `getChat` при `GET /api/seller/me`. |
| `seller-archive` (`S-ARCHIVE`, `v0.0.154`), `buyer-offer-reports` (`v0.0.75`), `operator-free-title-catalog` (`v0.0.135`), `seller-rating` (`v0.0.127`) | Доводится изоляция мягко удалённых строк `offers.deleted_at IS NOT NULL` в 5 запросах оператора и жалоб; исторические жалобы (`loadReport` + `readReportPhoto`) и расчёт рейтинга продавца полностью сохраняются. |

---

## 5. Ожидаемые модули и границы изменения

- Миграция и схема БД: `drizzle/migrations/0045_photo_quota_release.sql`, `drizzle/migrations/meta/_journal.json`, `src/modules/media/db/photos.table.ts`.
- Фото, квота и память Sharp: `src/modules/media/config/photo-limits.ts`, `src/modules/media/contracts/photo.contract.ts`, `src/modules/media/infrastructure/photos.repository.ts`, `src/modules/media/application/upload-photo.ts`, `src/modules/media/application/release-photo.ts`, `src/modules/media/processing/process-photo.ts`, `src/app/api/seller/photos/route.ts`, `src/app/api/seller/photos/[id]/route.ts`, `src/app/seller/_components/PhotoField.tsx`, `src/modules/offers/drafts/offer-drafts.ts`.
- Фоновое обновление `S-TG-CONTACT`: `src/modules/sellers/telegram-contact/telegram-contact.repository.ts`, `src/modules/sellers/telegram-contact/telegram-contact.application.ts`, `src/app/api/seller/me/route.ts`.
- Фильтры `deleted_at IS NULL`: `src/modules/moderation/infrastructure/moderation.repository.ts`, `src/modules/moderation/infrastructure/operator-catalog.repository.ts`, `src/modules/moderation/application/offer-reports.ts`, `src/modules/moderation/application/visit-outcomes.ts`, `src/modules/seller-rating/application/seller-complaints.ts`.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH5 |
|---|---|---|
| `DB migration` | **да** | Аддитивная миграция `0045` (`released_at timestamptz NULL` + частичный индекс), без переписывания строк; integration-тест апгрейда `0044 -> 0045` и обновление списков nullable-колонок в существующих upgrade-тестах |
| `public API` | **да** | Новый `DELETE /api/seller/photos/[id]` (защищён `sameOrigin` + auth + pilot allowlist + owner check); `503 PHOTO_PROCESSOR_BUSY` + `Retry-After` при переполнении очереди Sharp; `cardId: null` для удалённых карточек в жалобах продавца |
| `auth/security/privacy` | **да** | Невозможность освободить чужое или прикреплённое фото; суточный потолок `200` загрузок против заполнения диска; EXIF/GPS по-прежнему полностью удаляются; `DELETE` защищён `sameOrigin` |
| `concurrency/atomicity` | **да** | Атомарный `UPDATE ... RETURNING` при захвате фонового `getChat` исключает дублирование запросов при одновременных вкладках; FIFO-семафор Sharp ограничивает параллелизм до `2`; `DELETE` фото не трогает уже прикреплённые фото |
| `data loss` | **да** | Файлы в `PHOTO_STORAGE_DIR` и строки `photos` не удаляются никогда (R2 не затронут); исторические жалобы (`loadReport` + `readReportPhoto`) продолжают открываться после удаления карточки |
| `external service` | **да** | `after(...)` в `GET /api/seller/me` не блокирует ответ кабинета и глотает сетевые ошибки Telegram Bot API; при `OTP_DELIVERY_MODE !== 'telegram'` выполняется `0` внешних вызовов |

---

## 7. Acceptance criteria

1. Загрузка `50` фото и их удаление через `DELETE /api/seller/photos/[id]` (или через `×` в `PhotoField` / удаление черновика), замена фото на опубликованной карточке и старение брошенного фото старше `24 ч` освобождают квоту `50` неприкреплённых фото, при этом файлы в `PHOTO_STORAGE_DIR` остаются нетронутыми; попытка загрузить свыше `200` фото за `24 ч` отклоняется с `409 PHOTO_UNATTACHED_LIMIT`; освободить чужое или прикреплённое фото невозможно; прикрепить освобождённое фото к новому черновику/карточке невозможно.
2. `processPhoto` использует `sharp.cache(false)`, `sharp.concurrency(1)`, однократный декод в сырой буфер и FIFO-семафор `maxConcurrent = 2`: параллельная обработка `5` крупных изображений выполняется корректно с удалением EXIF/GPS и точными размерами `display ≤ 1600 px` / `thumb ≤ 480 px`, не более `2` декодов одновременно, а при переполнении очереди возвращается `503 PHOTO_PROCESSOR_BUSY` с `Retry-After`.
3. При `GET /api/seller/me` в режиме `OTP_DELIVERY_MODE=telegram`, если у продавца привязан Telegram-контакт старше `24 ч`, фоновый `after(...)` обновляет `username_checked_at` и `locations.telegram_username` через `getChat`, не задерживая ответ `200`, дедуплицируя параллельные вызовы и не ломая ответ при ошибке Telegram API; при `OTP_DELIVERY_MODE !== 'telegram'` не делается ни одного сетевого вызова.
4. После мягкого удаления архивной карточки (`offers.deleted_at IS NOT NULL`):
   - она исчезает из вкладки оператора «Вне каталога» (`freeTitleCards`) и ленты (`feedEvents`), а `listCardOffers` / `findSellerOfCard` / `findCardCatalogLink` / `setCardProduct` игнорируют удалённые строки;
   - новая жалоба/исход визита на удалённое предложение не принимается (`404`), а существующая историческая жалоба по-прежнему открывается через `loadReport` (`current: null`) и отдаёт доказательные фото через `readReportPhoto`;
   - в `listSellerComplaints` у жалобы на удалённую карточку возвращается `cardId: null` (без битой ссылки на редактор), а учёт рейтинга продавца не нарушается.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Unit:**
  - `process-photo-concurrency.test.ts`: проверка `maxConcurrent = 2`, переполнения очереди (`PHOTO_PROCESSOR_BUSY`), однократного декода с EXIF-ориентацией (поворот `90°`, удаление GPS/EXIF, точные размеры `display` и `thumb`).
- **Integration (PostgreSQL 18):**
  - `photo-quota-release-migration-upgrade.test.ts`: апгрейд `0044 -> 0045` с сохранением существующих строк `photos` (`released_at = NULL`);
  - `pilot-archive-tg-photos-oom.test.ts`:
    - освобождение квоты 50 фото (удаление через `DELETE /api/seller/photos/[id]`, удаление черновика, замена фото на опубликованной карточке, брошенные фото > 24 ч, запрет > 200 загрузок за 24 ч, сохранность `PHOTO_STORAGE_DIR`, запрет чужого/прикреплённого `DELETE` и повторной привязки освобождённого фото);
    - фоновое обновление `S-TG-CONTACT` на `GET /api/seller/me` через локальный Telegram-стаб (продление `username_checked_at`, смена username на точках, дедупликация 2 параллельных запросов, устойчивость к `500` от стаба, `0` вызовов без режима `telegram`);
    - все 5 запросов `offers.deleted_at IS NULL` (`freeTitleCards`/`feedEvents`, `listCardOffers`/`findSellerOfCard`, `findCardCatalogLink`/`setCardProduct`, `offer-reports`/`visit-outcomes` + сохранение `loadReport` с `current: null` и `readReportPhoto`, `listSellerComplaints` с `cardId: null`).
- **Existing regression + Branch CI:** `seller-archive.test.ts`, `perf-photos.test.ts`, `seller-archive-migration-upgrade.test.ts`, `seller-tg-contact.test.ts`, полный `KAIDA verify`, `CodeQL`, `Dependency review`.

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Внешний вид экранов и тексты не меняются (внутренняя надёжность квоты фото, памяти сервера, автопродления кнопки Telegram и чистоты списков оператора). После зелёного CI и проверки независимым контролёром PO передаётся краткий отчёт простым языком.

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `91e21ad`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | Экранный путь не меняется; обеспечивается безотказная работа принятых шагов [`P2-06.3`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-06) (загрузка, удаление и замена фото без ложной блокировки на 50-й фотографии и без падения сервера при загрузке нескольких тяжёлых фото), [`P1-07.1`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-07) / [`P2-03.1`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-03) (кнопка Telegram продавца не пропадает через 30 дней при его обычной работе на витрине), [`P2-15.3`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-15) и [`X-03.2`](../../product/CUSTOMER_JOURNEY_MAP.md#x-03) / [`X-04.2`](../../product/CUSTOMER_JOURNEY_MAP.md#x-04) (удалённые архивные карточки не висят в списках оператора и не дают битых ссылок в жалобах продавца, при этом история уже поданных жалоб сохраняется). |
| **Мнение автора** | **Согласен с картой пути и решениями PO 2026-12-20.** Все четыре исправления закрывают конкретные эксплуатационные дефекты, выявленные на предпилотном аудите, не меняя принятый UX и не нарушая инвариант бэкапов R2. |
| **Решение при расхождении** | Расхождений нет; все пункты входят в утверждённый шаг `PH5` очереди `EXECUTION_PLAN.md` §4.1а (решения PO 2026-12-20). |

---

## 11. Закрытие (`v0.0.159-pilot-archive-tg-photos-oom`)

- **PR:** `#367` (`slice/pilot-archive-tg-photos-oom`, финальный head `7f35d253cbe6be37d21bc187c3484dc54432e562`, `30` файлов) → влит в `main` коммитом **`225d84ca9bdaaf34767543a6ec332be8dfde983e`** (`2026-12-25`).
- **Branch CI (`7f35d253cbe6be37d21bc187c3484dc54432e562`):** `KAIDA verify` (`51779283956` PR / `51779241654` push), `CodeQL` (`51779283994` / `160075091277`), `Dependency review` (`51779283983`) — все **PASS**.
- **Merged-`main` CI (`225d84ca9bdaaf34767543a6ec332be8dfde983e`):** `KAIDA verify` (`51781978578`), `CodeQL` (`51781978581`) — все **PASS**.
- **Аннотированный чекпоинт-тег (`origin`):** `v0.0.159-pilot-archive-tg-photos-oom` (`9563b0a34e5077a97471a3a6a42fefad846ad3b3 -> 225d84ca9bdaaf34767543a6ec332be8dfde983e`).
- **KAIDA Controller:** Pre-PR `READY TO OPEN PR` → Pre-Merge `APPROVED FOR MERGE` → Post-Merge **`CHECKPOINT APPROVED`**.
- **Доставлено:** аддитивная миграция `0045_photo_quota_release.sql` и R2-безопасное логическое освобождение квоты 50 фото (с суточным потолком `200` загрузок и сохранением файлов `PHOTO_STORAGE_DIR`), защита памяти Sharp (`sharp.cache(false)`, `sharp.concurrency(1)`, однократный декод в сырой буфер, FIFO-семафор `maxConcurrent = 2`, `503 PHOTO_PROCESSOR_BUSY`), неблокирующее фоновое продление `S-TG-CONTACT` при `GET /api/seller/me` и фильтрация `offers.deleted_at IS NULL` во всех 5 оставшихся запросах оператора и жалоб с сохранением чтения исторических жалоб. Новой работы в PH5 нет.

