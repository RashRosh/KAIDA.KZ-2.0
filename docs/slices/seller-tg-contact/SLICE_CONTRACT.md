# `S-TG-CONTACT` — Telegram-контакт торговой точки через бот KAIDA со стабильным ID аккаунта — Slice Contract

- **Статус:** `CLOSED` (`v0.0.153-seller-tg-contact`, PR #358, merge `2e34c1d`, PO 2026-12-20 `D-1 = A, D-2 = A, D-3 = A, 4B`)
- **База:** `main` `5946614` (после `v0.0.152-market-text`), локальная ветка `slice/seller-tg-contact`
- **Требование:** `S-TG-CONTACT` (`docs/product/EXECUTION_PLAN.md` §5, строка `S-TG-CONTACT`; «Telegram-подтверждение контакта», F8); `docs/slices/point-contacts-hours/SLICE_CONTRACT.md` D2 («Telegram later, via a KAIDA bot that proves the account», 2026-09-26); `docs/product/FEATURE_MAP.md` п. 7 («Telegram — подключением»); макет S13 («привязка к стабильному ID аккаунта — смена username не ломает контакт»); `docs/product/CUSTOMER_JOURNEY_MAP.md` `P2-03.1`, `P2-03.3`, `P1-07.1`, `P1-06.3`, `P1-04.3`, `P1-15.2`.
- **Визуальный стандарт:** `docs/product/DESIGN_BASELINE.md` («Светлое атмосферное стекло», `AG-3` для кабинета продавца; `Medeo Sans`, радиусы `4/8/12/16 px`, `-webkit-backdrop-filter` перед `backdrop-filter`, WCAG AA ≥ 4.5:1, touch ≥ 44 px, `320 px` / `360 px` + `200 %` / desktop). `src/app/seller/kaida.css` не затрагивается.
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1): тот же бесплатный Telegram Bot API, что и в P2; в CI и E2E — только loopback-стаб, 0 внешних вызовов.
- **Миграции БД:** **1 аддитивная миграция `0042_seller_telegram_contact.sql`** (§5). Таблицы P2 (`telegram_otp_links`, `telegram_otp_link_tokens`) не меняются.
- **`O-PERF-I18N`:** 0 новых ключей в `buyer.ru.ts` / `buyer.kk.ts` (кнопка Telegram у покупателя уже есть: `offer.writeTelegram`); ~12–15 ключей только в `seller.ru.ts` / `seller.kk.ts`.

---

## 1. Задача пользователя

**Продавец (П2):** хочет, чтобы покупатели могли написать ему в Telegram, и чтобы этот контакт был **его** аккаунтом и не ломался, если он сменит `@username`.

**Покупатель (П1):** нажимает Telegram на предложении (B08) или на витрине точки (`/points/[id]`) и попадает именно в чат продавца этой точки, а не к постороннему человеку, который занял освободившийся username.

Сегодня обе цели не выполнены: username вводится текстом без доказательства владения (§2), а после смены username продавцом ссылка `https://t.me/<старый>` либо никуда не ведёт, либо ведёт к новому владельцу имени.

---

## 2. Фактическое состояние на `main` (evidence)

**Запись в `EXECUTION_PLAN.md` устарела.** Там сказано «значения лежат в БД и не показываются». Это было верно после `point-contacts-hours`, но с `v0.0.81` действует другое решение:

- **Telegram точки уже публичный и не проверяется** (`docs/slices/seller-ai-text-real-parser/SLICE_CONTRACT.md` §18, PO 2026-10-21; «Telegram per point now, **public when saved**, without bot verification»):
  - миграция `0031` — `locations.telegram_username text NULL`, CHECK `^[a-z][a-z0-9_]{3,30}[a-z0-9]$` (`src/modules/locations/db/locations.table.ts`);
  - нормализация и единственный строитель ссылки — `src/modules/locations/details/telegram-username.ts` (`normalizeTelegramUsername`, `telegramLink` → `https://t.me/<username>`);
  - сохранение — `PUT /api/seller/locations/:id/details`, поле `contacts.telegram` (`point-details.contract.ts`, `point-details.application.ts`), подсказка-чип `telegramSuggestion` (другая точка, иначе legacy `sellers.telegram_username`);
  - поле ввода — `src/app/seller/_components/PointDetailsFields.tsx` (`#point-telegram`, placeholder `@username`);
  - публичная проекция — `projectPointPublicContacts` (`point-public-contacts.ts`): username показывается **без проверки**, в отличие от телефона и WhatsApp (только `verified`);
  - читатели — `search.repository.ts`, `discovery.repository.ts` (`locationTelegramUsername`), `card-preview.ts`; кнопка — `buildContactActions` (`src/modules/sellers/contact/build-contact-actions.ts`), экраны `offer-details.tsx`, `buyer-ui.tsx`, `BuyerPointStorefrontView.tsx`.
- **Legacy `sellers.telegram_username`** (CHECK `^[a-z0-9_]{1,64}$`) публично не читается; используется только как источник чипа-подсказки.
- **Инфраструктура бота из P2 (`v0.0.148`, `docs/slices/pilot-auth-telegram-otp/SLICE_CONTRACT.md`):**
  - `POST /api/integrations/telegram/webhook` (`src/app/api/integrations/telegram/webhook/route.ts`): проверка `X-Telegram-Bot-Api-Secret-Token`; **отвечает `404`, если `OTP_DELIVERY_MODE !== 'telegram'`**;
  - разбор апдейта — `telegram-webhook-schema.ts`: `/start <token>` по шаблону `[A-Za-z0-9_-]{16,128}`, только `chat.type === 'private'`, не бот; **`from.username` сейчас не разбирается**;
  - обработчик — `telegram-webhook.ts` (`bindPendingTelegramUserToToken` → `request_contact` → код OTP);
  - клиент Bot API — `telegram-bot-api.ts`: **только `sendMessage`**, таймаут 5 с, `redirect: 'error'`;
  - конфиг — `otp-delivery.config.ts`: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_BOT_WEBHOOK_SECRET` (≥ 32), `TELEGRAM_API_BASE_URL` (не-loopback только `https`);
  - стаб — `tests/support/telegram-bot-stub.ts` / `telegram-bot-stub-server.ts`: **только `sendMessage`**, `__messages`, `__reset`, `__block`; E2E-сервер в режиме `telegram` — порт `3102` (`tests/e2e/pilot-auth-e2e.ts`).
  - **P2 §6 «Минимизация ПД и разделение доменов»:** связка входа `telegram_otp_links` никогда не раскрывается в публичном API и не смешивается с `locations.telegram_username`.
- **Тесты, которые закрепляют текущее поведение:** unit `point-telegram`, `contact-default`, `s10-contact-actions`; integration `point-telegram`, `point-contacts-hours`, `pilot-auth-telegram-otp`; E2E `point-telegram.spec.ts`, `contact-default.spec.ts`, `s10-contact-actions.spec.ts`, `pilot-auth-telegram-otp.spec.ts`.

---

## 3. Ссылка для покупателя: честный разбор

| Вариант | Что происходит на деле | Вывод |
|---|---|---|
| `https://t.me/<username>` | Открывает приложение Telegram на телефоне и десктопе, а без приложения — веб-страницу t.me с переходом в web-клиент. Работает для любого покупателя. Ломается, когда username сменён или удалён: старое имя никуда не ведёт или ведёт к новому владельцу. | **Единственная публичная ссылка.** Безопасна, только если username регулярно сверяется со стабильным ID (§4.4). |
| `tg://user?id=<id>` | Работает только внутри установленного приложения, у браузера без приложения нет обработчика. Клиент открывает профиль, только если уже «знает» этого пользователя (общий чат, контакт); для незнакомого покупателя обычно ничего не открывается или показывается ошибка. Публикует числовой ID — постоянный идентификатор человека. | **Не используется.** Ненадёжен для незнакомца и раскрывает стабильный ID. |
| `https://t.me/+<телефон>` | Открывается, только если продавец разрешил поиск по номеру в настройках приватности; раскрывает номер. | **Не используется.** Номер уже обслуживается правилами телефона/WhatsApp. |
| Переписка через бот KAIDA | Покупатель пишет боту, бот пересылает продавцу. Это отдельный продукт (inbox), CJM P2-03 «Перед проработкой» прямо разделяет эти задачи. | **Вне slice.** |

**Итог:** стабильный `telegram_user_id` служит **доказательством владения и ключом для обновления username**, а покупатель всегда получает `https://t.me/<актуальный username>`. Если у привязанного аккаунта сейчас нет username, кнопка Telegram покупателю **не показывается** (покупатель видит другие каналы или маршрут — P1-07.1 «Если не получается»).

---

## 4. Поведение

### 4.1 Подключение (продавец)

1. В настройках точки (`PointDetailsFields`) вместо текстового поля Telegram — блок **«Telegram»** с кнопкой **«Подключить через бота KAIDA»**. Блок показывается только когда бот настроен (`OTP_DELIVERY_MODE=telegram` и валидный конфиг бота); иначе — спокойная строка «Подключение Telegram сейчас недоступно» (в `dev`/`test` режиме без бота).
2. Нажатие → `POST /api/seller/telegram-contact/link` → `{ botUrl: 'https://t.me/<bot>?start=pc_<token>', expiresAt }`. Токен: `pc_` + 43 символа base64url (≤ 64 символов — лимит `start` у Telegram), одноразовый, срок **15 минут**, в БД хранится только SHA-256 digest (`digestOpaqueLinkToken`), привязан к `seller_id` вошедшего продавца. Повторное нажатие гасит прежний неиспользованный токен.
3. Продавец открывает бота и нажимает **Start** → webhook получает `/start pc_<token>`:
   - префикс `pc_` направляет апдейт в новый обработчик контакта; **все прочие токены идут в существующий OTP-путь P2 без изменений**;
   - токен валиден и не истёк → upsert `seller_telegram_contacts(seller_id, telegram_user_id = from.id, telegram_username = normalize(from.username) | NULL, linked_at, username_checked_at = now)`, токен помечается использованным;
   - бот отвечает (RU/KK по локали токена): «Telegram @<username> подключён к KAIDA. Вернитесь в кабинет и выберите точки» либо, без username: «У вашего аккаунта нет имени пользователя. Задайте его в настройках Telegram, затем нажмите «Обновить» в кабинете KAIDA»;
   - неверный/истёкший/использованный токен → нейтральное сообщение «Ссылка устарела, получите новую в кабинете», без записи.
   - Номер телефона **не запрашивается**: доказательство — то, что Start нажат из аккаунта, открывшего одноразовую ссылку из сессии продавца.
4. Кабинет опрашивает `GET /api/seller/telegram-contact` (`Cache-Control: no-store`) раз в 3 с, пока вкладка видима и токен не истёк; ответ: `{ status: 'none' | 'linked', username: string | null, checkedAt, botAvailable }`. **`telegram_user_id` не возвращается никогда.**
5. Привязка одна на продавца (**D-2 = A**, рекомендуется); в каждой точке переключатель **«Показывать Telegram покупателям»** (`PUT /api/seller/locations/:id/details`, аддитивное поле `contacts.telegramLinked: boolean`). Включение ставит `locations.telegram_verified_at = now` и `locations.telegram_username = текущий snapshot`; выключение обнуляет оба поля этой точки. Смена контакта одной точки не меняет других (P2-03.3).

### 4.2 Показ покупателю

- `projectPointPublicContacts` получает `telegramVerifiedAt`. При **D-1 = A** username публикуется только если `telegram_verified_at IS NOT NULL`; ссылка по-прежнему строится только `telegramLink()` на хосте `t.me`.
- Поверхности без изменения разметки: B08 (`offer-details.tsx`, включая превью продавца `card-preview.ts`), витрина точки `/points/[id]`, выдача/«Рядом»/«Для вас» (там, где кнопка Telegram уже есть). Нового бейджа «проверено» нет (0 ключей покупателя).

### 4.3 Отключение

- «Отключить Telegram» → `DELETE /api/seller/telegram-contact` → удаляется строка `seller_telegram_contacts`, у всех точек продавца с `telegram_verified_at IS NOT NULL` обнуляются `telegram_username` и `telegram_verified_at` (одна транзакция).

### 4.4 Обновление username (стабильный ID)

- Бот получает актуальный username двумя бесплатными способами:
  1. **Любое сообщение** этого пользователя боту (`from.username`) — обновление snapshot без лишних вызовов;
  2. **`getChat(chat_id = telegram_user_id)`** — новый метод в `telegram-bot-api.ts` (тот же таймаут 5 с, `redirect: 'error'`), читает `result.username`.
- Когда вызывается `getChat` — решение **D-3** (рекомендуется A: при открытии продавцом «Мои точки» / настроек точки, если `username_checked_at` старше 24 ч, плюс кнопка «Обновить» не чаще 1 раза в минуту).
- Результат применяется в одной транзакции к `seller_telegram_contacts` и ко **всем** точкам продавца с `telegram_verified_at IS NOT NULL`:
  - новый username → обновить snapshot везде;
  - username исчез → `telegram_username = NULL` (кнопка у покупателя скрыта), `telegram_verified_at` сохраняется, при возврате username кнопка возвращается сама; продавец видит «У вашего Telegram нет имени пользователя — покупатели не видят кнопку»;
  - ошибка сети/`5xx` → snapshot не меняется, продавец видит «Не удалось проверить Telegram, попробуйте позже»;
  - `400 chat not found` (аккаунт удалён или недоступен) → `telegram_username = NULL` везде, продавец видит «Подключите Telegram заново».
- **Защита от устаревания:** если успешной проверки не было **30 дней**, username скрывается у покупателя до следующей успешной проверки (проекция сравнивает `username_checked_at`). Поведение `getChat` для пользователя, заблокировавшего бота, проверяется на реальном Bot API в ручной приёмке; в CI оно задаётся стабом.

---

## 5. Данные — миграция `0042_seller_telegram_contact.sql` (аддитивная)

1. **`seller_telegram_contacts`** — отдельный домен, не связан с `telegram_otp_links`:
   - `seller_id uuid PRIMARY KEY REFERENCES sellers(id) ON DELETE CASCADE`
   - `telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0)`
   - `telegram_username text NULL` CHECK тем же шаблоном, что у `locations`
   - `linked_at timestamptz NOT NULL`, `username_checked_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`
   - индекс по `telegram_user_id` (обновление по входящему сообщению). Уникальность не требуется: один человек может вести двух продавцов.
2. **`telegram_contact_link_tokens`**: `token_digest char(64) PRIMARY KEY` (CHECK `^[0-9a-f]{64}$`), `seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE`, `locale text NOT NULL` (`ru`/`kk`), `created_at`, `expires_at` (CHECK `expires_at > created_at`), `consumed_at NULL`; индекс по `expires_at`; очистка истёкших старше 1 ч при создании нового токена (как в P2) и в существующем purge P3.
3. **`locations.telegram_verified_at timestamptz NULL`** — точка показывает привязанный через бот контакт.
4. Существующие строки не меняются: `telegram_username` остаётся как есть, `telegram_verified_at = NULL`. При **D-1 = A** такие typed-значения перестают показываться покупателю, но не удаляются (продавец может подключить бота и включить точку).
5. Тест апгрейда `0041 → 0042` (PG18): 0 изменённых строк в существующих таблицах, новые колонки `NULL`; upgrade-тесты, сравнивающие `SELECT *` по `locations`, учитывают новую nullable-колонку так же, как это сделано для `0041`.

---

## 6. API (аддитивно)

| Метод | Назначение | Ошибки |
|---|---|---|
| `POST /api/seller/telegram-contact/link` | одноразовая ссылка на бота | `401`, `403` (не продавец / пилотный allowlist), `503 TELEGRAM_CONTACT_UNAVAILABLE` (бот не настроен), `429` (≥ 5 ссылок за 10 мин) |
| `GET /api/seller/telegram-contact` | статус, `username`, `checkedAt`, `botAvailable`; при D-3 = A — ленивое обновление через `getChat` | `401`, `403` |
| `POST /api/seller/telegram-contact/refresh` | ручное «Обновить» | `429` чаще 1/мин, `503` при сбое Bot API |
| `DELETE /api/seller/telegram-contact` | отключение | `401`, `403` |
| `PUT /api/seller/locations/:id/details` | новое `contacts.telegramLinked: boolean`; при D-1 = A строковое `contacts.telegram` → `400 TELEGRAM_BOT_REQUIRED` (кроме `null` — очистка) | `409 TELEGRAM_NOT_LINKED`, если нет привязки |
| `POST /api/integrations/telegram/webhook` | ветка `/start pc_<token>`; разбор `from.username` (необязательное поле) | без изменений для OTP |

Ни один ответ не содержит `telegram_user_id`, `telegram_chat_id` или digest токена.

---

## 7. CI и E2E без внешних вызовов

- Стаб `tests/support/telegram-bot-stub.ts` получает `getChat` и управление `POST /__users` (`{ id, username | null, status: 'ok' | 'not_found' | 'error' }`); `sendMessage`, `__block`, `__messages` не меняются.
- E2E — на существующем сервере `3102` (`OTP_DELIVERY_MODE=telegram`, loopback `TELEGRAM_API_BASE_URL`); тест сам шлёт webhook-апдейт с секретом, как в `pilot-auth-telegram-otp.spec.ts`. Сервер `3100` (`test`-режим) показывает «Подключение недоступно».

---

## 8. Сверка с закрытыми контрактами

| Контракт | Влияние |
|---|---|
| `point-contacts-hours` (D2: Telegram — позже, через бот KAIDA, доказывающий аккаунт) | Реализует отложенное D2. Телефон, WhatsApp, часы не меняются. |
| `seller-ai-text-real-parser` §18 (Telegram публичный при сохранении, без бота, PO 2026-10-21) | **Меняется при D-1 = A** (typed-ввод снимается, typed-значения скрываются), **сохраняется при D-1 = B**. Явное решение PO обязательно. Чип `telegramSuggestion` при D-1 = A удаляется. |
| `S-CONTACT-DEFAULT` (`v0.0.79`) | Telegram в предзаполнение не входит; без изменений. При D-2 = A новая точка Telegram сама не включает (явный переключатель). |
| `P2` `pilot-auth-telegram-otp` (`v0.0.148`) | OTP-путь, таблицы `telegram_otp_links` / `telegram_otp_link_tokens`, `request_contact`, оператор и allowlist не меняются. Webhook расширяется только веткой префикса `pc_` и необязательным `from.username`. Разделение доменов §6 сохраняется: связка входа не используется для контакта точки. |
| `P3` `pilot-perimeter-retention` | Токены контакта входят в существующий purge; новых таймеров нет (при D-3 = A). |
| `O-PERF-I18N` (`v0.0.143`) | 0 ключей покупателя; ключи только в словарях продавца. |
| `design-ag2-buyer-glass` / `design-ag3-seller-glass` | Кнопка покупателя не меняется; блок продавца на токенах `AG-3`, без правок `kaida.css`. |
| `B-MARKET-TEXT` (`v0.0.152`) | Независимые колонки; не затрагивается. |

---

## 9. Сверка с CJM (`PROJECT_RULES.md` §3.1)

| Раздел | Содержание |
|---|---|
| **Шаги и основание** | **P2-03.1** («Неподтверждённый контакт остаётся приватным»; сейчас Telegram публичен без проверки — расходится), **P2-03.3** («Самостоятельное подтверждение Telegram/Instagram и сохранение связи после смены handle требуют своих правил» — этот slice задаёт правила для Telegram; «Смена контакта одной точки не меняет других»), **P1-07.1** («Telegram по действующим правилам показа handle»; «Нет контакта — доступный маршрут или адрес»), **P1-06.3** / **P1-04.3** (доступный контакт из подробностей и выдачи), **P1-15.2** (витрина точки). |
| **Мнение автора** | **Согласен.** Привязка через бот приводит Telegram к правилу P2-03.1 и FEATURE_MAP п. 7 («Telegram — подключением»), а обновление по стабильному ID закрывает вопрос P2-03.3. Для покупателя путь P1-07.1 не меняется: та же кнопка, тот же `t.me`, но к правильному человеку. Instagram остаётся вне slice (point-contacts-hours D4). |
| **Решение при расхождении** | Расхождение текущего кода с P2-03.1 возникло решением PO 2026-10-21; его пересмотр — **D-1**. Нужно утверждение PO по D-1, D-2, D-3 и миграции `0042`. |

---

## 10. Вне slice

Instagram; переписка покупателя с продавцом через бот (inbox); бот как канал ввода товаров (S21); публичный бейдж «проверено»; фоновые таймеры обновления (кроме D-3 = B); платные сервисы.

## 11. STOP conditions

- Нужна правка таблиц или OTP-логики P2, или связка входа начинает использоваться для контакта точки → STOP.
- `telegram_user_id` попадает в любой ответ API, DOM или лог → STOP.
- Любой внешний сетевой вызов в CI/E2E → STOP.
- Ключи покупателя > 0 или правка `kaida.css` / нижней навигации покупателя → STOP.
- Миграция `0042` меняет существующие строки → STOP.

## 12. План проверки

| Уровень | Что проверяем |
|---|---|
| **Unit** | разбор `/start pc_<token>` и `from.username`; маршрутизация префикса (OTP-токены не задеты); нормализация username из Telegram; `projectPointPublicContacts` с `telegramVerifiedAt` и 30-дневным порогом; клиент `getChat` (ok / нет username / `400` / `5xx` / таймаут). |
| **Integration (PG18)** | апгрейд `0041 → 0042`; полный цикл ссылки: создание, повтор гасит прежний токен, истечение, повторное использование, чужой продавец; upsert и повторная привязка другим аккаунтом; переключатель точки; fan-out обновления username на все включённые точки; исчезновение username; `400 chat not found`; отключение; `401/403/429/503`; отсутствие `telegram_user_id` во всех ответах; регрессия `pilot-auth-telegram-otp`, `point-telegram` (переписывается под D-1), `point-contacts-hours`. |
| **E2E (production build, сервер `3102` + стаб)** | mobile `360 px`, `320 px + 200 %`, desktop, RU/KK: продавец подключает Telegram → webhook Start → статус «@shop_one» → включает точку → покупатель на B08 и `/points/[id]` видит Telegram с `href="https://t.me/shop_one"` → стаб меняет username на `shop_two` → «Обновить» → покупатель видит `shop_two`; username убран → кнопки нет; отключение; 0 ошибок консоли и гидратации, 0 горизонтального переполнения. Сервер `3100`: «Подключение недоступно». |
| **Gate** | lint, typecheck, unit + PG18 integration + E2E, независимый аудит KAIDA Controller, зелёный branch CI (`KAIDA verify` + `CodeQL`), ручная приёмка PO с реальным ботом (смена username, блокировка бота). |

---

## 13. Решения PO

### D-1. Что делать с уже введёнными текстом username (решение 2026-10-21)?
- **A (рекомендуется):** покупателю показывается только Telegram, подключённый через бот. Текстовое поле убирается; введённые раньше username не удаляются, но скрываются, пока продавец не подключит бот. Соответствует P2-03.1 и FEATURE_MAP п. 7; в закрытом пилоте (10–30 продавцов) затрагивает немногих.
- **B:** подключение через бот добавляется, а текстовый ввод остаётся публичным как сейчас. Стабильность после смены username есть только у подключённых.

### D-2. Привязка на продавца или на точку?
- **A (рекомендуется):** один Telegram на продавца, в каждой точке переключатель «Показывать покупателям».
- **B:** отдельная привязка через бот для каждой точки (разные аккаунты на разных точках, больше шагов).

### D-3. Как часто сверять username со стабильным ID?
- **A (рекомендуется):** при открытии продавцом кабинета точек, если с прошлой проверки прошло > 24 ч, плюс кнопка «Обновить» и любое сообщение продавца боту; без проверки 30 дней — кнопка у покупателя скрывается.
- **B:** то же плюс ежедневная фоновая проверка всех привязок (нужны таймеры VPS из `O-PAID-INFRA`; до VPS работает как A).

### Утверждено PO 2026-12-20

- **D-1 = A:** покупатель видит только Telegram, подключённый через бот. Текстовый ввод снимается; ранее введённые `locations.telegram_username` не удаляются, а скрываются, пока точка не включена через бот (явная ревизия решения PO 2026-10-21).
- **D-2 = A:** одна привязка `seller_telegram_contacts` на продавца, в каждой точке переключатель «Показывать мой Telegram»; обновлённый username применяется ко всем включённым точкам.
- **D-3 = A:** `getChat` при открытии кабинета (не чаще раза в 24 ч), кнопка «Обновить сейчас» и обновление по любому входящему сообщению продавца боту; без успешной проверки 30 дней кнопка у покупателя скрывается; 0 платной инфраструктуры.
- **4B:** полный цикл PR → CI → merge → tag `v0.0.153-seller-tg-contact` после независимого PASS KAIDA Controller.
- Миграция `0042_seller_telegram_contact.sql` утверждена.

---

## 14. Закрытие

- **PO authorization:** 2026-12-20 (`D-1 = A`, `D-2 = A`, `D-3 = A`, режим `4B` — публикация, merge и тег после независимого PASS от KAIDA Controller и зелёного CI).
- **KAIDA Controller:** независимая проверка — **PASS** (один nit: mojibake `§4.4` в комментарии `point-public-contacts.ts`, исправлен в `0b68825`).
- **Локальная верификация:** unit + PG18 integration 73 / 73 PASS, 51 / 51 Playwright E2E PASS, `O-PERF-I18N` — 0 новых ключей покупателя, разделение с OTP P2 сохранено.
- **PR и финальный head:** PR #358 (`slice/seller-tg-contact`), final head `2e2441b204e237baa35c2ded7cccdf137ce7ac75`. Первый branch CI на `0b68825` упал на `market-text.spec.ts:88` (mobile и desktop): форма первой точки (продавца ещё нет) монтировала блок Telegram, и `GET /api/seller/telegram-contact` отвечал `403 SELLER_REQUIRED` в консоль. Исправление `2e2441b`: блок Telegram показывается только когда продавец уже существует (§4.1 — привязка принадлежит продавцу); авторизация маршрута и тест не ослаблены.
- **Branch CI на `2e2441b`:** `KAIDA verify` (push `50597800050`, PR `50597804498`) PASS, `CodeQL` / `Analyze JavaScript / TypeScript` (`50597804446`) PASS, `Review dependency changes` (`50597804480`) PASS.
- **Merge в `main`:** `2e34c1dfcd139e36e1b0d45af00beb1f50979e65` (2026-12-20).
- **Merged-main CI на `2e34c1d`:** `KAIDA verify` `50599586315` PASS; `CodeQL` `50599586368` PASS.
- **Аннотированный тег (`origin`):** `v0.0.153-seller-tg-contact` на `2e34c1dfcd139e36e1b0d45af00beb1f50979e65`.
- **Границы:** 1 аддитивная миграция `0042_seller_telegram_contact.sql`; таблицы и OTP-логика P2 не менялись; Instagram и inbox через бот остаются отдельными задачами.
