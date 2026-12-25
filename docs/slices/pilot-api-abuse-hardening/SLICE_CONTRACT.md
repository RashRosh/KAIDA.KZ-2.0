# PH4 (`pilot-api-abuse-hardening`) — Защита маршрутов кабинета и пуш-подписок по списку приглашённых продавцов, лимит попыток и частота кодов подтверждения телефона точки, защита от перебора запросов и ежедневная очистка устаревших сессий и кодов — Slice Contract

- **Статус:** `CLOSED` (`v0.0.158-pilot-api-abuse-hardening`, PR #366, merge `91e21ad`)
- **База:** `main` @ `0ef6c68` (`v0.0.157-pilot-config-logs-onboarding`), ветка `slice/pilot-api-abuse-hardening`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH4** из предпилотной очереди `PH1 → PH6` (решения PO 2026-12-20)
- **Покрываемые ID и находки аудита:** `O-ABUSE`, `O-AUTH`, `O-PILOT` (закрытие лазеек загрузки фото, адресных подсказок и пуш-подписок для неприглашённых пользователей; лимит 5 ошибок и пауза между отправками одноразовых кодов подтверждения телефона торговой точки; снятие лишней блокировки карточки при открытии формы жалобы/отзыва гостем; защита публичных маршрутов от наплыва автоматических запросов и кросс-сайтовой подделки запросов за HTTPS-прокси; ответ `200 OK` боту Telegram на длинные сообщения `> 512` символов; ежедневная очистка истёкших сессий и одноразовых кодов `pnpm identity:purge`)
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / схему БД:** **0 изменений макетов, CSS (`kaida.css` не трогается) и клиентских словарей (`0` новых ключей в `ru`/`kk` — используются уже существующие ключи `error.OTP_*`); 1 аддитивная миграция БД `0044` (`contact_verification_challenges.failed_attempts` + индексы истории и истечения)**

---

## 1. Единая задача slice

Закрыть оставшиеся серверные лазейки перед допуском реальных пользователей в закрытый пилот: не позволять неприглашённым аккаунтам загружать фотографии в хранилище, опрашивать адресный справочник или регистрировать сторонние адреса пуш-уведомлений; защитить одноразовые коды подтверждения телефона торговой точки тем же лимитом попыток и частотой отправки, что и вход; убрать блокировку карточки продавца при простом открытии окна отзыва гостем; укрепить защиту от спама запросами и подделки кросс-сайтовых запросов за боевым веб-сервером и добавить ежедневную автоматическую очистку просроченных сессий и одноразовых кодов.

---

## 2. Объём работ (Scope)

### 2.1 Допуск только разрешённых участников пилота на загрузку фото, адресные подсказки и пуш-подписки
- **`POST /api/seller/photos` (`src/app/api/seller/photos/route.ts`):**
  - после проверки авторизации проверять `await isPilotSellerAllowed(user)`: при `false` (в боевом режиме `PILOT_SELLER_ALLOWLIST_MODE=allowlist` для неприглашённого покупателя без кабинета продавца) отклонять загрузку до чтения файла с `403 { error: { code: 'PILOT_SELLER_INVITE_ONLY', message: 'Кабинет продавца открыт по приглашению в пилот KAIDA.' } }`;
  - сохраняет 100% совместимость с приглашёнными продавцами, действующими продавцами, операторами и локальным R3 smoke (`ops/deployment/tls.spec.ts`, где `PILOT_SELLER_ALLOWLIST_MODE=off`).
- **`GET /api/seller/address-suggestions` (`src/app/api/seller/address-suggestions/route.ts`):**
  - проверять `await isPilotSellerAllowed(user)` (именно `isPilotSellerAllowed`, а не наличие уже созданной записи `sellers`, чтобы приглашённый продавец получал автодополнение адреса уже при создании своей первой торговой точки до `POST /api/seller/setup`); при `false` возвращать `403 PILOT_SELLER_INVITE_ONLY`.
- **`POST /api/push/subscriptions` (`src/app/api/push/subscriptions/route.ts`, `src/modules/reminders/**`):**
  - пуш-напоминания в продукте предназначены только продавцам (`actuality-reminders` §3): на `POST` требовать `await isPilotSellerAllowed(user)` и наличие кабинета продавца (`findSellerByOwner`), иначе `403 PILOT_SELLER_INVITE_ONLY` / `403 SELLER_REQUIRED` (`DELETE /api/push/subscriptions` остаётся доступным при выходе из аккаунта на любой поверхности);
  - **Allowlist доменов Web Push вендоров (защита от SSRF):** разрешать только стандартные HTTPS-адреса браузерных пуш-служб на порту по умолчанию (`443`, без логина/пароля в URL и без сырых IP): `fcm.googleapis.com`, `*.push.services.mozilla.com` (включая `updates.push.services.mozilla.com`), `*.push.apple.com` (включая `web.push.apple.com`) и `*.notify.windows.com`; любые сторонние или внутренние URL отклонять с `400 INVALID_SUBSCRIPTION`;
  - **Лимит подписок на одного пользователя (`MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5`):** при сохранении новой подписки под блокировкой строки пользователя (`FOR NO KEY UPDATE`) оставлять не более `5` самых свежих устройств пользователя (автоматически удаляя самые старые записи сверх лимита, чтобы переустановка браузера не блокировала продавцу уведомления и не раздувала таблицу).

### 2.2 Защита одноразовых кодов подтверждения телефона торговой точки (`contact_verification_challenges`, миграция `0044`)
- Добавить аддитивную миграцию `drizzle/migrations/0044_contact_verification_protection.sql` (и обновить `src/modules/identity/db/contact-verification-challenges.table.ts`):
  - колонка `failed_attempts integer NOT NULL DEFAULT 0` с ограничением `CHECK (failed_attempts >= 0)`;
  - индексы `(owner_user_id, created_at)` и `(phone_e164, created_at)` для быстрой проверки частоты отправки и индекс `auth_sessions (expires_at)` для ежедневной очистки.
- В `requestContactVerification` (`src/modules/identity/application/contact-verification.ts`):
  - сериализовать выпуск кодов транзакционными advisory-блокировками по владельцу и целевому номеру телефона;
  - применять ту же политику частоты отправки `otpPolicy(config)` (`intervalSeconds = 60`, `requestLimit = 5` за `windowSeconds = 900`), проверяя историю как по целевому `phone_e164`, так и по `owner_user_id` (чтобы нельзя было ни заспамить один номер, ни перебирать чужие номера в Telegram каждую секунду); при превышении возвращать `AuthError('OTP_REQUEST_THROTTLED', 429, ..., { retryAfterSeconds })` + заголовок `Retry-After` в `pointErrorResponse`.
- В `consumeContactVerification` и `confirmPointContactCode` (`contact-verification.ts`, `point-details.application.ts`, `telegram-otp.repository.ts`, `operator-manual-otp.ts`):
  - сериализовать проверку кода advisory-блокировкой;
  - ограничить число неверных попыток `maxFailures = 5` (`IDENTITY_OTP_MAX_FAILED_ATTEMPTS`, по аналогии с `auth_otp_challenges`): при неверном коде увеличивать `failed_attempts` и **фиксировать транзакцию до выброса ошибки** (чтобы счётчик и стирание `code_encrypted` при исчерпании 5-й попытки не откатывались транзакцией!): попытки 1–4 возвращают `401 INVALID_OTP`, 5-я и последующие — `409 OTP_ATTEMPTS_EXHAUSTED` со стиранием зашифрованного кода доставки;
  - учитывать `failed_attempts < maxFailures` в `isUnderlyingChallengeActive` (Telegram-бот и экран ручной подстраховки оператора не выдают код по исчерпанному challenge);
  - в `PointDetailsFields.tsx` отображать существующие локализованные сообщения `error.OTP_REQUEST_THROTTLED`, `error.OTP_ATTEMPTS_EXHAUSTED`, `error.OTP_NOT_ACTIVE`, `error.OTP_EXPIRED`, `error.INVALID_OTP_CHALLENGE` без сброса открытого поля ввода кода при раннем нажатии «Отправить повторно» (`0` новых ключей словаря).

### 2.3 Снятие блокировки карточки продавца с гостевого `GET /api/offers/[id]/report-context`
- В `src/modules/moderation/application/offer-reports.ts` (`loadReportContext` / `contextOf`):
  - для чтений (`loadReportContext` на `GET /api/offers/[id]/report-context` и `loadReport`) убрать `lockCards` и `SELECT ... FOR UPDATE` / `FOR SHARE`, читая согласованный снимок в `REPEATABLE READ READ ONLY` транзакции (0 блокировок строк и 0 блокировок продавца при открытии окна отзыва/жалобы гостями);
  - для всех пишущих операций (`submitReport`, `resolveReport`, `submitVisitOutcome`) полностью сохранить `lockCards` и `FOR UPDATE` / `FOR SHARE` + проверку `version` (`409 STALE_CONTEXT`).

### 2.4 Усиление `public-rate-limit` (`nearby`, `GET /api/search`, `route`, LRU при `429`, бескуковый `visit-outcome`)
- В `src/modules/perimeter/public-rate-limit.ts`:
  - исправить обновление порядка LRU при `429`: когда ключ достигает лимита (`existing.count >= rule.limit`), обновлять его позицию в хвосте `Map`, чтобы активно атакующий IP не вытеснялся первым при приходе новых ключей и не получал обнуление счётчика; при переполнении `maxBuckets` вытеснять одноразовые (`count === 1`) записи раньше заблокированных;
  - добавить и подключить лимиты на публичные маршруты чтения/навигации:
    - `POST /api/discovery/nearby` (`nearby-post`: `60` запросов / `60 с` с одного HMAC-IP);
    - `GET /api/search` (`search-get`: `120` запросов / `60 с` до обращения к БД, сохраняя внутренний порог записи аналитики `search-get-event` = `30 / 60 с` из P3);
    - `GET /api/offers/[id]/route` (`offer-route-get`: `60` запросов / `60 с`);
    - `GET /api/offers/[id]/report-context` (`report-context-get`: `60` запросов / `60 с`);
  - ужесточить бескуковый `POST /api/offers/[id]/visit-outcome`: если гостевой запрос приходит **без** валидной cookie `kaida_visitor` (`existingVisitorToken(request) === null`), применять отдельный узкий лимит `visit-outcome-cookieless` (`3` запроса за `15 минут` на один HMAC-IP поверх общего `visit-outcome-guest` `15 / 15 мин`), пресекая обход суточной квоты ботами, сбрасывающими cookies, без ущерба для реальных браузеров (которые получают `Set-Cookie: kaida_visitor` с первого же ответа).

### 2.5 Единая проверка `sameOrigin` с поддержкой HTTPS за обратным прокси Caddy
- Вынести единый helper `sameOrigin(request: Request)` в `src/modules/perimeter/same-origin.ts` (и переиспользовать из `src/app/api/reports/_http.ts` и `src/app/api/favourites/route.ts`):
  - отклонять запросы с `Sec-Fetch-Site` отличным от `'same-origin'` и `'none'`;
  - при наличии заголовка `Origin` сверять `host` с `Host` и **определять ожидаемый протокол с учётом `X-Forwarded-Proto` от Caddy** (`https:` на боевом HTTPS-домене, с fallback на `new URL(request.url).protocol` в локальной среде без прокси), устраняя ложный `403` при отправке жалоб, отзывов, избранного и ответов продавца через HTTPS-прокси Caddy;
  - в `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps` явно задать `header_up X-Forwarded-Proto {http.request.scheme}`, чтобы клиент не мог подделать схему;
  - подключить проверку `sameOrigin(request)` (`403 FORBIDDEN`) ко всем браузерным изменяющим маршрутам (`POST` / `PUT` / `PATCH` / `DELETE`) в `/api/auth/**`, `/api/favourites`, `/api/interests/**`, `/api/push/subscriptions`, `/api/reports`, `/api/offers/[id]/visit-outcome`, `/api/offers/[id]/action-events`, `/api/seller/**` и `/api/operator/**` (не затрагивая серверные машинные вебхуки `POST /api/integrations/telegram/webhook` и `POST /api/internal/actuality-reminders/run`, защищённые собственными секретными заголовками).

### 2.6 Устойчивость вебхука Telegram к длинным сообщениям (`> 512` символов → `200 OK`)
- В `src/modules/identity/delivery/telegram-webhook-schema.ts` и `telegram-webhook.ts`:
  - не отклонять валидные JSON-обновления Telegram (`update_id` — целое число) с HTTP `400`, если пользователь прислал боту длинный текст (`> 512` символов, например случайно вставил прайс-лист в чат бота): принимать `text` любой длины как корректное сообщение и при `text.length > 512` сразу классифицировать его как `{ kind: 'ignore' }` → ответ **`200 OK { ok: true }`** без разбора токенов и без зацикливания повторных доставок со стороны серверов Telegram.

### 2.7 Ежедневная очистка истёкших сессий и одноразовых кодов (`pnpm identity:purge`)
- Добавить модуль `src/modules/identity/application/purge-expired-identity.ts` и CLI `pnpm identity:purge` (`src/cli/purge-identity-records.ts`, флаг `--dry-run`, пакетное удаление `LIMIT 5000` под ограниченной DML-ролью БД `kaida_app`, в логах только обезличенные счётчики без телефонов и токенов):
  - `auth_sessions`: удалять записи с `expires_at < now`;
  - `auth_otp_challenges` и `contact_verification_challenges`: удалять записи, у которых одновременно `expires_at < cutoff` и `created_at < cutoff`, где `cutoff = min(now - 24h, now - max(windowSeconds, intervalSeconds))` (гарантированно не затрагивая ни активные коды, ни окно расчёта лимитов отправки);
  - `telegram_otp_link_tokens` и `telegram_contact_link_tokens`: удалять истёкшие одноразовые токены привязки с `expires_at < now - 24h` (не затрагивая активные привязки `telegram_otp_links`, `seller_telegram_contacts` и неизменяемый журнал `operator_manual_otp_events`).
- Включить `pnpm identity:purge` в ежедневные расписания `ops/deployment/schedules/systemd/kaida-purge-daily.service`, `ops/deployment/schedules/cron/kaida-maintenance.cron`, проверку `ops/deployment/scripts/verify-perimeter-retention.ts` (`pnpm deploy:verify-retention`) и документацию `docs/ops/PILOT_PERIMETER_RETENTION.md`.

---

## 3. Вне границ slice (Explicit out of scope)

- Фильтры `offers.deleted_at IS NULL` в запросах модерации, автопродление свежести `S-TG-CONTACT`, освобождение квоты 50 фото и семафор памяти Sharp — **PH5**.
- Возврат UI-доступа к не-AI пакетному созданию карточек (`/seller/batch`) — **PH5b**.
- Контрольная чистая сборка и нагрузочный прогон полного боевого Docker-стека — **PH6**.
- Изменения визуального дизайна, вёрстки, `kaida.css` или текстов клиентских словарей.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Влияние в PH4 и соблюдение §4 |
|---|---|
| `pilot-auth-telegram-otp` (`P2`, `v0.0.148`) и `S8` / `point-contacts-hours` | Усиление безопасности по `EXECUTION_PLAN.md` §4.1а: `isPilotSellerAllowed` распространяется с `POST /api/seller/setup` на `POST /api/seller/photos`, `GET /api/seller/address-suggestions` и `POST /api/push/subscriptions`; для `contact_verification_challenges` включаются те же лимиты частоты (`60 с`, `5 / 15 мин`) и попыток (`failed_attempts <= 5`), что и для входа; вебхук Telegram отвечает `200 OK` на сообщения `> 512` символов вместо `400`. |
| `pilot-perimeter-retention` (`P3`, `v0.0.149`) | Расширение периметра по `EXECUTION_PLAN.md` §4.1а: добавляются лимиты `POST /api/discovery/nearby`, `GET /api/search` (`120 / 60 с` поверх `30 / 60 с` записи событий), `GET /api/offers/[id]/route`, `GET /api/offers/[id]/report-context` и узкий лимит бескукового `visit-outcome` (`3 / 15 мин`), чинится порядок LRU при `429`, а в ежедневный цикл очистки добавляется `pnpm identity:purge`. |
| `buyer-offer-reports` (`v0.0.75`) и `visit-outcome` (`v0.0.98`) | Чтение `GET /api/offers/[id]/report-context` перестаёт брать блокировку карточки и `FOR UPDATE`; все проверки версии и блокировки при отправке жалобы/исхода визита сохраняются; `sameOrigin` корректно учитывает `X-Forwarded-Proto: https` за Caddy. |
| `actuality-reminders` (`v0.0.48`) | Пуш-подписки ограничиваются разрешёнными продавцами, списком доверенных доменов браузерных пуш-служб и лимитом `5` устройств на пользователя с автоматическим вытеснением самых старых записей. |
| `r3-deployment-preparation` (`v0.0.73`) | При `PILOT_SELLER_ALLOWLIST_MODE=off` локальный R3 smoke (`ops/deployment/tls.spec.ts`) продолжает проходить без изменений. |

---

## 5. Ожидаемые модули и границы изменения

- Миграция и схема БД: `drizzle/migrations/0044_contact_verification_protection.sql`, `drizzle/migrations/meta/_journal.json`, `src/modules/identity/db/contact-verification-challenges.table.ts`, `src/modules/identity/db/auth-sessions.table.ts`.
- Identity & OTP точки: `src/modules/identity/application/contact-verification.ts`, `src/modules/identity/application/purge-expired-identity.ts`, `src/modules/identity/application/operator-manual-otp.ts`, `src/modules/identity/delivery/telegram-otp.repository.ts`, `src/modules/identity/delivery/telegram-webhook-schema.ts`, `src/modules/locations/details/point-details.application.ts`, `src/app/api/seller/points/_shared.ts`, `src/app/api/seller/points/contact-codes/route.ts`, `src/app/seller/_components/PointDetailsFields.tsx`, `src/cli/purge-identity-records.ts`.
- Допуск продавцов и Web Push: `src/app/api/seller/photos/route.ts`, `src/app/api/seller/address-suggestions/route.ts`, `src/app/api/push/subscriptions/route.ts`, `src/modules/sellers/application/pilot-seller-access.ts`, `src/modules/reminders/application/push-endpoint-policy.ts`, `src/modules/reminders/infrastructure/reminders.repository.ts`.
- Модерация и периметр: `src/modules/moderation/application/offer-reports.ts`, `src/modules/perimeter/public-rate-limit.ts`, `src/modules/perimeter/same-origin.ts`, `src/app/api/reports/_http.ts`, `src/app/api/favourites/route.ts`, `src/app/api/discovery/nearby/route.ts`, `src/app/api/search/route.ts`, `src/app/api/offers/[id]/route/route.ts`, `src/app/api/offers/[id]/report-context/route.ts`, `src/app/api/offers/[id]/visit-outcome/route.ts` и браузерные изменяющие API-маршруты `src/app/api/**`.
- Конфигурация и расписания: `ops/deployment/Caddyfile`, `ops/deployment/Caddyfile.vps`, `ops/deployment/schedules/systemd/kaida-purge-daily.service`, `ops/deployment/schedules/cron/kaida-maintenance.cron`, `ops/deployment/scripts/verify-perimeter-retention.ts`, `docs/ops/PILOT_PERIMETER_RETENTION.md`, `package.json`.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH4 |
|---|---|---|
| `DB migration` | **да** | Аддитивная миграция `0044` (`DEFAULT 0 NOT NULL` без переписывания данных + индексы), совместимая с разделением ролей `kaida_deploy` / `kaida_app` из PH2; тест на чистой БД и миграциях |
| `public API` | **да** | Коды `403 PILOT_SELLER_INVITE_ONLY`, `429 RATE_LIMITED` / `OTP_REQUEST_THROTTLED` + `Retry-After`, `409 OTP_ATTEMPTS_EXHAUSTED`, `400 INVALID_SUBSCRIPTION`, `200 OK` на длинные сообщения вебхука Telegram |
| `auth/security/privacy` | **да** | Закрытие обхода allowlist на фото/адресах/пушах, защита от SSRF на Web Push endpoint, защита от перебора 6-значного кода точки, единый `sameOrigin` за HTTPS-прокси, ежедневное удаление просроченных сессий и телефонов из таблиц challenge |
| `concurrency/atomicity` | **да** | Advisory-блокировки при выпуске и проверке кода точки, коммит инкремента `failed_attempts` до выброса ошибки, снятие блокировок `FOR UPDATE` с гостевого `GET report-context` |
| `data loss` | **да** | Строгая отсечка `cutoff` в `identity:purge` (удаляются только давно истёкшие сессии, коды старше 24 ч и вне окна лимитов; активные привязки Telegram и аудит оператора никогда не удаляются; режим `--dry-run`) |
| `external service` | **да** | Ответ `200 OK` серверам Telegram на длинные пользовательские сообщения (предотвращение очередей повторов) и строгий allowlist доменов браузерных пуш-служб |

---

## 7. Acceptance criteria

1. При `PILOT_SELLER_ALLOWLIST_MODE=allowlist` неприглашённый пользователь без кабинета продавца получает `403 PILOT_SELLER_INVITE_ONLY` на `POST /api/seller/photos`, `GET /api/seller/address-suggestions` и `POST /api/push/subscriptions`; приглашённый продавец получает `200` на `GET /api/seller/address-suggestions` ещё до создания первой точки; `POST /api/push/subscriptions` отклоняет неразрешённые домены (`400 INVALID_SUBSCRIPTION`) и хранит не более `5` свежих подписок на пользователя.
2. Для `contact_verification_challenges` действуют пауза `60 с` и лимит `5` отправок за `15 минут` (по номеру и по владельцу, ответ `429 OTP_REQUEST_THROTTLED` с `Retry-After`) и лимит `5` неверных попыток ввода кода (`1..4` → `401 INVALID_OTP` с сохранением счётчика в БД, `5`-я → `409 OTP_ATTEMPTS_EXHAUSTED` со стиранием зашифрованного кода доставки и прекращением выдачи в Telegram / у оператора).
3. Параллельный или зависший гостевой `GET /api/offers/[id]/report-context` не блокирует обновление карточки продавцом (`0` блокировок `lockCards` и `FOR UPDATE`), тогда как `POST /api/reports` и `POST /api/offers/[id]/visit-outcome` сохраняют полную защиту от гонок (`409 STALE_CONTEXT`).
4. `public-rate-limit` сохраняет заблокированные (`429`) ключи в хвосте LRU при приходе новых ключей, защищает `POST /api/discovery/nearby`, `GET /api/search`, `GET /api/offers/[id]/route`, `GET /api/offers/[id]/report-context` и ограничивает бескуковый `POST /api/offers/[id]/visit-outcome` до `3` запросов за `15 минут` с одного источника (не мешая гостям с cookie `kaida_visitor`).
5. Единый `sameOrigin(request)` пропускает легитимные HTTPS-запросы через обратный прокси (`X-Forwarded-Proto: https` + совпадающий `Host`), отклоняет чужие `Origin` и `Sec-Fetch-Site: cross-site` с `403` на всех изменяющих браузерных маршрутах и не блокирует вебхук Telegram и внутренний запуск напоминаний.
6. `POST /api/integrations/telegram/webhook` возвращает `200 OK` на сообщения с текстом длиннее `512` символов (вплоть до лимита Telegram `4096` и выше), не вызывая повторных доставок от Telegram.
7. `pnpm identity:purge` (включая `--dry-run` в `pnpm deploy:verify-retention`, `systemd` и `cron`) работает под ограниченной ролью `kaida_app`, удаляет только истёкшие `auth_sessions` и старые записи `auth_otp_challenges`, `contact_verification_challenges`, `telegram_otp_link_tokens`, `telegram_contact_link_tokens` старше 24 часов, не затрагивая активные сессии, свежие коды в окне лимитов, привязки Telegram и журнал оператора, и не выводит телефоны или токены в логи.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Unit:**
  - `push-endpoint-policy`: матрица разрешённых (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`) и запрещённых (`localhost`, внутренние IP, нестандартный порт, `http://`, произвольный домен) URL;
  - `public-rate-limit`: тест удержания `429`-бакета в LRU при приходе новых одноразовых ключей и тесты новых scopes;
  - `same-origin`: матрица `Origin` + `Host` + `X-Forwarded-Proto: https` за обратным прокси Caddy, `Origin: null`, чужой домен, `Sec-Fetch-Site: cross-site`, не-браузерный клиент без `Origin`;
  - `telegram-webhook`: сообщения `> 512` и `4096` символов → `{ kind: 'ignore' }` → `200 OK`.
- **Integration (PostgreSQL 18):**
  - проверка `403 PILOT_SELLER_INVITE_ONLY` на `POST /api/seller/photos`, `GET /api/seller/address-suggestions` (включая `200` для приглашённого продавца до `setupSeller`) и `POST /api/push/subscriptions` + вытеснение старых пуш-подписок сверх `5` устройств;
  - тест `contact_verification_challenges`: пауза `60 с` / `5 за 15 мин` (в том числе при смене номера владельцем), сохранение `failed_attempts` в БД после ошибок `401`, блокировка на 5-й ошибке (`409 OTP_ATTEMPTS_EXHAUSTED`) и отказ выдачи кода ботом/оператором после исчерпания попыток;
  - конкурентный тест `GET /api/offers/[id]/report-context` на живой транзакции с `FOR UPDATE` у продавца: гостевой `GET` не ждёт и не блокирует запись карточки;
  - тест `pnpm identity:purge` (в том числе под ограниченной ролью `kaida_app`): сохранение активных сессий, свежих challenge, `telegram_otp_links` и `operator_manual_otp_events` при удалении истёкших записей.
- **Full regression / Branch CI:** `KAIDA verify`, `CodeQL`, `Dependency review`.

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Изменений внешнего вида экранов и текстов нет (внутренняя защита от спама, перебора кодов и злоупотреблений). После зелёного CI и проверки независимым контролёром PO передаётся краткий отчёт простым языком.

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `0ef6c68`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | Экранный путь не меняется. Серверно защищаются шаги: [`P1-01`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-01) / [`P1-02`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-02) / [`P1-05`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-05) / [`P1-07.2`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-07) (защита поиска, ленты «Рядом» и перехода в 2ГИС от перегрузки ботами), [`P1-14`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-14) и [`X-03.1`](../../product/CUSTOMER_JOURNEY_MAP.md#x-03) (открытие формы отзыва/жалобы гостем больше не блокирует карточку продавцу; защита от бескуковой накрутки исходов визита; корректная работа отправки за HTTPS-прокси), [`P2-01`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-01) / [`P2-02.1`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-02) / [`P2-06.3`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-06) / [`P2-17`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-17) (допуск к подсказкам адресов, загрузке фото и пуш-напоминаниям только приглашённых продавцов пилота), [`P2-03.1`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-03) (лимит попыток и частота отправки кода подтверждения телефона торговой точки) и [`P1-16`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-16) / [`X-08`](../../product/CUSTOMER_JOURNEY_MAP.md#x-08) (устойчивость Telegram-бота к длинным сообщениям и ежедневная очистка устаревших сессий и кодов). |
| **Мнение автора** | **Согласен с картой пути и решениями PO 2026-12-19 / 2026-12-20.** Особо важно, что проверка допуска на подсказках адресов (`P2-02.1`) оставляет автодополнение работающим для приглашённого продавца уже на самой первой торговой точке, а починка `sameOrigin` за HTTPS-прокси предотвращает отказ отправки отзывов и избранного на боевом домене. |
| **Решение при расхождении** | Расхождений нет; все пункты входят в утверждённый шаг `PH4` очереди `EXECUTION_PLAN.md` §4.1а (решения PO 2026-12-20). |

---

## 11. Закрытие (`v0.0.158-pilot-api-abuse-hardening`)

- **PR:** [#366](https://github.com/RashRosh/KAIDA.KZ-2.0/pull/366) (`slice/pilot-api-abuse-hardening`, финальный head `4d4c26938cb5eff45ed5a26982e8c9df9a51e09f`) → влит в `main` коммитом `91e21ad8ab99dec0e5913bc3e6a08999caee05cb` (`2026-12-25`).
- **Branch CI на `4d4c26938cb5eff45ed5a26982e8c9df9a51e09f`:** `KAIDA verify` (`51764318989` push / `51764323974` PR) `SUCCESS`, `CodeQL` `51764323917` `SUCCESS`, `Dependency review` `51764323846` `SUCCESS`.
- **Merged-`main` CI на `91e21ad8ab99dec0e5913bc3e6a08999caee05cb`:** `KAIDA verify` `51770813928` `SUCCESS`, `CodeQL` `51770813906` `SUCCESS`, `OpenSSF Scorecard` `51770814034` `SUCCESS`.
- **Аннотированный тег (`origin`):** `v0.0.158-pilot-api-abuse-hardening` (`65f00eb880a9a05d467fa2c97cc9dff4adcd4aea -> 91e21ad8ab99dec0e5913bc3e6a08999caee05cb`).
- **KAIDA Controller:** Pre-merge `APPROVED FOR MERGE`, Post-merge `CHECKPOINT APPROVED`.
