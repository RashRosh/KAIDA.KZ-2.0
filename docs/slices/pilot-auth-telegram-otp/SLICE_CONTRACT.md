# P2 (`pilot-auth-telegram-otp`) — Доставка OTP через Telegram-бота, fail-closed отключение тестового кода, ручная подстраховка оператором и пилотный allowlist продавцов — Slice Contract

- **Статус:** `CLOSED` (`v0.0.148-pilot-auth-telegram-otp`, PR #348, merge `c3fcd53`; PO approval 2026-12-19: `1A, 2A, 3A, 4B`)
- **База:** `main` `4b9cd09` (PR #347 — закрытие P1; последний чекпоинт-тег `v0.0.147-pilot-legal-support-copy` на `920f338`)
- **Покрываемые ID:** `O-AUTH`, `O-PILOT` (1A — закрытый круг 10–30 продавцов при свободном поиске покупателей), оставшаяся часть `O-PRELAUNCH-COPY` (fail-closed отключение `testOtpDelivery` / `auth.testCode` в production для входа и подтверждения контактов точки) — `EXECUTION_PLAN.md` §2, §4, §4.1, §5.2
- **Визуальный стандарт:** [DESIGN_BASELINE.md](../../product/DESIGN_BASELINE.md) («Светлое атмосферное стекло», `Medeo Sans`, радиусы `4/8/12/16 px`, WCAG AA ≥ 4.5:1, цели ≥ 44 / 52 px; `src/app/seller/kaida.css` не изменяется; клиентский словарь покупателя остаётся под бюджетом `O-PERF-I18N` `≤ 25 %`)
- **Граница доставки:** mobile + desktop, `ru` и `kk` (KK предварительный; вычитка `O-KK-PROOF` — после пилота)

---

## 1. Задача пользователя и цели slice

Перед допуском реальных пользователей в закрытый пилот (решения PO 2026-12-19: `O-AUTH` Вариант А, `O-PILOT` 1A + 2A + 3A, `O-PRELAUNCH-COPY` 3A):
1. **Бесплатная реальная доставка OTP (0 ₸):** покупатель и продавец получают 6-значный одноразовый код в Telegram-боте KAIDA без платных SMS-провайдеров — и при входе (`AuthModal`), и при подтверждении дополнительного номера торговой точки (`PointContactStatus`).
2. **Полное fail-closed отключение тестового кода в production:** в боевом окружении `testOtpDelivery` физически невозможно включить; ни `POST /api/auth/otp/request`, ни `POST /api/seller/points/contact-codes` никогда не отдают `code` в HTTP-ответе, а `AuthModal` и `PointDetailsFields` никогда не показывают баннер «Тестовый режим» / `auth.testCode`.
3. **Ручная подстраховка оператором:** если у приглашённого пилотного продавца нет Telegram или возник сбой доставки, оператор KAIDA может безопасно и под аудит продиктовать ему разовый код для его уже открытого окна входа — без ослабления защиты остальных пользователей.
4. **Пилотный allowlist продавцов (10–30 продавцов):** создать профиль продавца и открыть кабинет продавца в пилотном режиме могут только приглашённые номера (и уже существующие продавцы/операторы). Покупатели при этом продолжают свободно искать, смотреть витрины, входить в аккаунт, добавлять в «Сохранённое», отмечать интерес и отправлять исход визита / жалобы без ограничений.

---

## 2. Архитектура и объём (Scope)

### 2.1 Единая фабрика `OtpDelivery` и fail-closed отключение `testOtpDelivery` (`O-PRELAUNCH-COPY`)
- Вводится единый серверный модуль конфигурации и фабрики доставки `src/modules/identity/delivery/otp-delivery.config.ts` и `resolveOtpDelivery()`, используемый в **обеих** точках выдачи кодов:
  1. вход по телефону: `POST /api/auth/otp/request` (`src/app/api/auth/otp/request/route.ts`);
  2. подтверждение контакта точки: `POST /api/seller/points/contact-codes` → `requestPointContactCode` (`src/modules/locations/details/point-details.application.ts`).
- Переменная среды `OTP_DELIVERY_MODE` принимает значения `telegram` | `test`:
  - **Значение по умолчанию при пустой переменной:** в `NODE_ENV=production` — строго `telegram` (**fail-closed**); вне `production` (`dev`/`vitest`) — `test`.
  - **Жёсткий боевой запрет `test` (невозможно обойти ошибкой конфигурации):**
    - Когда `cookieSecure === true` (в `identity.config.ts` это `IDENTITY_COOKIE_SECURE=true` или пустой `IDENTITY_COOKIE_SECURE` при `NODE_ENV=production`), режим `OTP_DELIVERY_MODE=test` **безусловно запрещён**: резолвер логирует одно сообщение об ошибке (без секретов) и завершается fail-closed ошибкой `503 AUTH_UNAVAILABLE`.
    - Для локального production-билда в Playwright E2E (`pnpm start` на `127.0.0.1:3100`, где `NODE_ENV=production` и `IDENTITY_COOKIE_SECURE=false`) режим `test` допускается **только** при одновременном выполнении трёх условий: `OTP_DELIVERY_MODE=test` **AND** `OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD=1` **AND** `IDENTITY_COOKIE_SECURE=false`.
    - В `deploy:preflight` добавляется проверка, что в боевом окружении `OTP_DELIVERY_MODE=telegram`, `OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD` не задан, а `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` и `TELEGRAM_BOT_WEBHOOK_SECRET` (≥ 32 символов) валидны.
- **Типизированный ответ `OtpDeliveryReceipt` (дискриминированное объединение):**
  - `{ mode: 'test'; code: string }` — только в локальном/тестовом режиме `test`;
  - `{ mode: 'telegram'; status: 'sent'; botUsername: string }` — код уже отправлен ботом в привязанный чат Telegram (`code` отсутствует в JSON);
  - `{ mode: 'telegram'; status: 'link_required'; botUsername: string; botUrl: string }` — номер ещё не привязан к боту (или пользователь заблокировал бота); возвращается одноразовая deep-link ссылка `https://t.me/<botUsername>?start=<opaque_token>` (`code` отсутствует в JSON).

### 2.2 Доставка OTP через бесплатного Telegram-бота KAIDA (`O-AUTH`)
- **Два сценария работы пользователя (без хранения открытого OTP в БД):**
  1. **Повторный вход (телефон уже привязан в `telegram_otp_links`):**
     - Пользователь вводит номер в `AuthModal` (или жмёт «Подтвердить» в `PointContactStatus`).
     - Существующий `requestOtp()` / `requestContactVerification()` создаёт запись в `auth_otp_challenges` / `contact_verification_challenges` (с тем же HMAC-SHA256 `otp_digest`, теми же TTL 5 мин, интервалом 60 с, лимитом 5/15 мин и source-защитой `v0.0.76`).
     - `telegramOtpDelivery.deliver()` находит `telegram_chat_id` по `phone_e164` и вызывает Telegram Bot API `sendMessage` с 6-значным кодом (на языке запроса `ru`/`kk`, с указанием срока действия и предупреждением никому не передавать код).
     - Если `sendMessage` успешен → HTTP `201` с `{ mode: 'telegram', status: 'sent', botUsername }`. Код нигде в БД не сохраняется.
     - Если Telegram вернул `403 Forbidden` (пользователь заблокировал бота или удалил чат) → старая привязка в `telegram_otp_links` удаляется и выполняется автоматический переход к сценарию первичной привязки (`link_required`).
     - Если Telegram API временно недоступен / таймаут (5 с) / `5xx` → `AuthError('AUTH_UNAVAILABLE', 503)` без утечки секретов (challenge остаётся закрыт/неиспользован).
  2. **Первый вход (телефон ещё не привязан к боту):**
     - `telegramOtpDelivery.deliver()` генерирует 256-битный случайный `opaque_token` (`base64url`), сохраняет его `SHA-256` дайджест в `telegram_otp_link_tokens` вместе с зашифрованным конвертом `code_encrypted` (**AES-256-GCM**, случайный 12-байтный IV, ключ выводится через HKDF-SHA256 из `IDENTITY_OTP_HMAC_SECRET_HEX`, AAD = `${purpose}\0${challengeId}\0${phoneE164}`, TTL = `challenge.expiresAt`).
     - HTTP `201` возвращает `{ challenge, delivery: { mode: 'telegram', status: 'link_required', botUsername, botUrl: 'https://t.me/<bot>?start=<opaque_token>' }, retryAfterSeconds }`.
     - В браузере `AuthModal` сразу переходит на шаг ввода кода, показывая понятную кнопку **«Открыть бота KAIDA в Telegram»** (`target="_blank" rel="noopener noreferrer"`) и поле для 6 цифр ниже.
     - В Telegram пользователь нажимает **Start** → webhook получает `/start <opaque_token>` (только `chat.type === 'private'`), проверяет валидность и неистёкший срок токена, привязывает `pending_telegram_user_id` к токену и отвечает нативной кнопкой **`KeyboardButton { text: 'Поделиться номером телефона', request_contact: true }`**.
     - Пользователь нажимает кнопку в Telegram → webhook получает `message.contact`:
       - **Защита от подмены номера:** строго проверяется `contact.user_id === message.from.id` (исключает пересылку чужого контакта) и строгое совпадение `normalizeKzPhone(contact.phone_number) === token.phone_e164`. При несовпадении бот вежливо отвечает, что номер в Telegram не совпадает с указанным на сайте, привязка не создаётся и код не отправляется.
       - При совпадении в одной транзакции: сохраняется/обновляется `(phone_e164, telegram_user_id, telegram_chat_id)` в `telegram_otp_links`; проверяется, что `challenge` всё ещё активен (не истёк, не использован, не заменён); атомарно считывается и **обнуляется** (`code_encrypted = NULL`, `delivered_at = now`) зашифрованный код; бот отправляет 6-значный код в чат и убирает клавиатуру (`ReplyKeyboardRemove`).
     - Пользователь возвращается в уже открытый `AuthModal` и вводит 6 цифр — `POST /api/auth/otp/verify` и формат сессий **не меняются**.
- **Webhook-эндпоинт `POST /api/integrations/telegram/webhook`:**
  - `runtime = 'nodejs'`, `Cache-Control: no-store`.
  - Авторизация строго по заголовку Telegram `X-Telegram-Bot-Api-Secret-Token` через `timingSafeEqual` против `TELEGRAM_BOT_WEBHOOK_SECRET` (минимум 32 символа). Если режим не `telegram` или секрет не задан — fail-closed `404`; при неверном заголовке — `401`.
  - Валидация тела строгой Zod-схемой; любые не-приватные чаты (`group`, `supergroup`, `channel`) и посторонние апдейты безопасно игнорируются с `200 OK` (чтобы Telegram не копил очередь ретраев).
  - Исходящие вызовы к Telegram Bot API: `redirect: 'error'`, таймаут `5 000 ms`, хост по умолчанию `https://api.telegram.org`. Переопределение `TELEGRAM_API_BASE_URL` разрешено на `http://` **только** для loopback (`127.0.0.1` / `localhost` / `::1`) для детерминированных тестов — точно по паттерну `seller-text-input.config.ts`. Токен бота и коды OTP никогда не попадают в логи и ответы.

### 2.3 Изменения UI в `AuthModal.tsx` и `PointDetailsFields.tsx` (`RU + KK`)
- **`AuthModal.tsx`:**
  - При `delivery.mode === 'test'`: сохраняется прежнее поведение для локальной разработки и существующих E2E.
  - При `delivery.mode === 'telegram'`: баннер «Тестовый режим» и `auth.testCode` **не рендерятся никогда**.
    - Если `status === 'sent'`: спокойный информационный блок на light-glass токенах «Код отправлен в Telegram-бот `@<botUsername>`» + короткая ссылка «Открыть Telegram» (`https://t.me/<botUsername>`) + стандартное поле ввода 6 цифр, таймер повторной отправки и кнопка «Изменить номер».
    - Если `status === 'link_required'`: пронумерованная 2-шаговая подсказка (1. Откройте бота и подтвердите номер кнопкой «Поделиться контактом» — 2. Введите полученный 6-значный код ниже), заметная кнопка `≥ 44 px` «Открыть бота KAIDA в Telegram» (`href={delivery.botUrl}`, `target="_blank" rel="noopener noreferrer"`), поле ввода 6 цифр и спокойная подпись для пилотных продавцов о помощи поддержки (если задан `@kaidasup` / `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME`, без навязывания лишней перегрузки).
  - Полностью сохраняются: строка согласия из P1, focus trap, Escape, backdrop, возврат фокуса, `useSyncExternalStore`-гидратация (`v0.0.145`), `sourceGuidance` и обработка всех ошибок OTP (`v0.0.74` / `v0.0.76`).
- **`PointDetailsFields.tsx` (`PointContactStatus`):**
  - Те же состояния `sent` и `link_required` (с кнопкой «Открыть бота KAIDA в Telegram» для подтверждаемого номера) и полное отсутствие `auth.testCode` в не-`test` режиме.
- **Бюджет `O-PERF-I18N`:** в `buyer.ru.ts` / `buyer.kk.ts` и `seller.ru.ts` / `seller.kk.ts` добавляется ≤ 12 коротких UI-ключей (< 1 КБ); все тексты сообщений самого Telegram-бота живут в серверном модуле `src/modules/identity/delivery/telegram-bot-messages.ts` (0 байт в клиентском бандле).

### 2.4 Ручная подстраховка оператором (`/operator/pilot-access`, `O-AUTH` + `O-PILOT` 3A)
- Доступна **только** операторам из `OPERATOR_PHONES` (для всех остальных — строгий `404`, идентичный отсутствующему маршруту, по контракту `operator-post-check`).
- В шапке/верхней панели `/operator` (рядом с `ReportsLink` «Жалобы») добавляется кнопка перехода **«Пилот · Доступ»** (`/operator/pilot-access`).
- **Как работает выдача разового кода продавцу без Telegram (`POST /api/operator/pilot/manual-otp`):**
  1. Приглашённый продавец на своём телефоне вводит номер в `AuthModal` (или подтверждает номер точки в `PointContactStatus`) и нажимает «Получить код» → на сервере уже создан активный challenge с `code_encrypted` в `telegram_otp_link_tokens`.
  2. Продавец связывается с оператором (по телефону или при личном онбординге).
  3. Оператор на `/operator/pilot-access` вводит номер продавца (`+7 …`), выбирает/указывает короткую причину (например, «Нет Telegram при онбординге») и нажимает **«Показать активный код для входа»**.
  4. Сервер строго проверяет:
     - вызывающий — действующий оператор (`operatorOf`);
     - целевой номер состоит в активном **пилотном allowlist продавцов** (или принадлежит уже существующему продавцу пилота);
     - целевой номер **не является номером оператора** (`!operatorPhones.has(targetPhone)` — исключает эскалацию прав между операторами);
     - для этого номера прямо сейчас существует активный (не истёкший, не использованный, не заменённый) challenge с невыданным `code_encrypted`.
  5. В одной транзакции сервер расшифровывает и **немедленно стирает** `code_encrypted = NULL` (`operator_revealed_at = now`), записывает неизменяемую запись в `operator_manual_otp_events` (`operator_user_id`, `target_phone_e164`, `purpose`, `challenge_id`, `reason`, `created_at`) и возвращает код оператору один раз с заголовком `Cache-Control: no-store`.
  6. Оператор диктует 6 цифр продавцу; продавец вводит их в **то же уже открытое окно** `AuthModal` / `PointContactStatus` и входит обычным путём. Повторный запрос того же challenge невозможен (`code_encrypted` уже стёрт).

### 2.5 Пилотный allowlist продавцов (`O-PILOT` 1A, 10–30 продавцов)
- Режим управляется переменной `PILOT_SELLER_ALLOWLIST_MODE`: `off` (по умолчанию в dev/CI и после выхода из закрытого пилота) | `allowlist` (включается в пилотном production-окружении).
- **Кто допускается к кабинету продавца при `PILOT_SELLER_ALLOWLIST_MODE=allowlist`:**
  1. любой пользователь, чей `phoneE164` присутствует в allowlist (БД-таблица `pilot_seller_allowlist` и/или `PILOT_SELLER_PHONES` — см. Решение 1 для PO);
  2. любой пользователь, у которого уже есть созданная запись `sellers` (`owner_user_id = user.id` — защита от случайной блокировки уже подключённых продавцов);
  3. операторы из `OPERATOR_PHONES`.
- **Серверные точки проверки:**
  - `POST /api/seller/setup`: если режим `allowlist` и пользователь не допущен → `403 { error: { code: 'PILOT_SELLER_INVITE_ONLY', message: 'Кабинет продавца открыт по приглашению в пилот KAIDA.' } }`.
  - `GET /api/seller/me`: аддитивно возвращает `{ seller, pilotSellerAllowed: boolean }` (существующие клиенты и контракты не ломаются).
- **Интерфейс для неприглашённого пользователя:**
  - Покупательский контур (`/`, `/nearby`, `/offers/[id]`, `/points/[id]`, `/sellers/[id]`, `/favourites`, `/more`, вход, «Сохранённое», «Интерес», исход визита и жалобы) работает **полностью свободно для всех** без allowlist.
  - Если вошедший пользователь без допуска продавца открывает `/seller` или `/seller/points` (или нажимает «Перейти в кабинет продавца» в `/more`), вместо формы создания точки он видит спокойный экран на токенах «Светлого атмосферного стекла» (`data-testid="pilot-seller-invite-only"`): заголовок «Пилот KAIDA для продавцов», короткое пояснение, что размещение товаров сейчас открыто по приглашению для ограниченного круга продавцов (10–30 точек), внешнюю кнопку «Написать в поддержку в Telegram» (если задан `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME`, fail-closed) и кнопку «Вернуться к поиску» (`/`).

### 2.6 Схема БД — аддитивная миграция `drizzle/migrations/0040_pilot_auth_telegram_otp.sql`
Ни одна существующая таблица и колонка не удаляются и не изменяются. Добавляются 3–4 компактные таблицы (4-я — `pilot_seller_allowlist` при выборе PO `1A`):

1. **`telegram_otp_links`** (минимальная подтверждённая связка для доставки кодов; без username/ФИО/переписки):
   - `phone_e164 text PRIMARY KEY CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')`
   - `telegram_user_id bigint NOT NULL UNIQUE`
   - `telegram_chat_id bigint NOT NULL`
   - `linked_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
2. **`telegram_otp_link_tokens`** (короткоживущие одноразовые токены привязки и зашифрованный одноразовый конверт кода):
   - `token_digest char(64) PRIMARY KEY CHECK (token_digest ~ '^[0-9a-f]{64}$')`
   - `purpose text NOT NULL CHECK (purpose IN ('login', 'point_contact'))`
   - `challenge_id uuid NOT NULL`
   - `phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')`
   - `code_encrypted text` (AES-256-GCM `v1:<iv_b64>:<tag_b64>:<ct_b64>`, обнуляется в `NULL` сразу после отправки ботом или выдачи оператором)
   - `pending_telegram_user_id bigint` (фиксируется при `/start <token>`, сверяется при `message.contact`)
   - `locale text NOT NULL DEFAULT 'ru' CHECK (locale IN ('ru', 'kk'))`
   - `created_at timestamptz NOT NULL`
   - `expires_at timestamptz NOT NULL CHECK (expires_at > created_at)`
   - `delivered_at timestamptz`
   - `operator_revealed_at timestamptz`
   - Индексы: `(phone_e164, purpose, created_at DESC)`, `(expires_at)`, частичный индекс `(pending_telegram_user_id) WHERE delivered_at IS NULL AND operator_revealed_at IS NULL`.
   - Автоматическая очистка просроченных строк (`expires_at < now() - interval '1 hour'`) выполняется при создании нового токена и через CLI/обслуживание.
3. **`operator_manual_otp_events`** (неизменяемый журнал ручной выдачи кодов оператором):
   - `id uuid PRIMARY KEY`
   - `operator_user_id uuid NOT NULL REFERENCES users(id)`
   - `target_phone_e164 text NOT NULL CHECK (target_phone_e164 ~ '^\+[1-9][0-9]{7,14}$')`
   - `purpose text NOT NULL CHECK (purpose IN ('login', 'point_contact'))`
   - `challenge_id uuid NOT NULL`
   - `reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 1 AND 200)`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - Индекс: `(created_at DESC)`, `(target_phone_e164, created_at DESC)`.
4. **`pilot_seller_allowlist`** *(при утверждении Решения `1A` PO)*:
   - `phone_e164 text PRIMARY KEY CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')`
   - `note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200)`
   - `added_by_user_id uuid REFERENCES users(id)`
   - `created_at timestamptz NOT NULL DEFAULT now()`

### 2.7 Переменные окружения (`.env.example`) и детерминированный тест-контур
- Новые документированные переменные в `.env.example`:
  - `OTP_DELIVERY_MODE=test` (в боевом окружении строго `telegram`)
  - `OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD=0` (только для локального E2E с `IDENTITY_COOKIE_SECURE=false`; в боевом окружении запрещено)
  - `TELEGRAM_BOT_TOKEN=` (секрет, никогда не логируется)
  - `TELEGRAM_BOT_USERNAME=` (без `@`, напр. `kaida_auth_bot`, валидируется `normalizeTelegramUsername`)
  - `TELEGRAM_BOT_WEBHOOK_SECRET=` (минимум 32 символа)
  - `TELEGRAM_API_BASE_URL=` (опционально; по умолчанию `https://api.telegram.org`; `http://` разрешён только для loopback в тестах)
  - `PILOT_SELLER_ALLOWLIST_MODE=off` (`off` | `allowlist`)
  - `PILOT_SELLER_PHONES=` (опциональный список KZ-номеров через запятую)
- В `playwright.config.ts`: сервер `3100` сохраняет `OTP_DELIVERY_MODE=test` + `OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD=1` + `IDENTITY_COOKIE_SECURE=false` для стабильности всех 50+ существующих E2E-тестов; отдельный loopback-стаб `tests/support/telegram-bot-stub-server.ts` + E2E-сценарий на `OTP_DELIVERY_MODE=telegram` и `PILOT_SELLER_ALLOWLIST_MODE=allowlist` проверяют реальный webhook, `request_contact`, повторный вход, операторскую подстраховку, allowlist продавцов и отсутствие `code` в HTTP/DOM.

---

## 3. Вне границ slice (Explicit out of scope)

- Платный SMS-провайдер (Mobizon.kz и аналоги) и `O-OTP-AUTOFILL` (отложены решением PO `O-AUTH` Вариант А).
- Telegram как публичный контакт торговой точки (`S-TG-CONTACT`) и Telegram как канал ввода карточек (`S-TG-CHANNEL`) — `telegram_otp_links` используется **исключительно** для доставки OTP и никогда не публикуется покупателям.
- `ops/deployment/Caddyfile` (`X-Kaida-Client-IP`), rate-limits на публичные POST-события и ежедневное расписание `purge` / ротации бэкапов — **P3 (`pilot-perimeter-retention`)**.
- AI-ввод (`SELLER_*_INPUT` остаётся `off`), вычитка `O-KK-PROOF`, закупка VPS (`O-PAID-INFRA`), правки `src/app/seller/kaida.css`.

---

## 4. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `4b9cd09`.

| Шаг CJM | Поведение в карте пути | Что делает P2 и соответствие |
|---|---|---|
| `P1-01.1`, `P1-01.3` (Первый визит, свободный поиск) | Поиск, просмотр и внешние действия доступны гостю без навязанного входа. | **Соответствует.** Гостевой путь не затрагивается; allowlist касается только создания/открытия кабинета продавца. |
| `P1-16.1` (Ввожу телефон и код) | Пользователь вводит `+7`, затем одноразовый код; тестовый режим и реальная доставка различимы; ошибки, истечение и «Закрыть» сохраняют контекст. | **Соответствует.** В `telegram`-режиме тестовый баннер и `auth.testCode` полностью отсутствуют; при первом входе показан понятный шаг привязки к Telegram-боту, при повторном — мгновенная отправка кода в чат; закрытие и ошибки работают по прежним правилам. |
| `P1-16.2` (Продолжаю исходное действие) | Возврат к избранному, жалобе, отслеживанию или входу продавца без повторного OTP. | **Соответствует.** `POST /api/auth/otp/verify`, формат cookie-сессии и коллбэк `onAuthenticated` не меняются. |
| `P2-01.1` – `P2-01.3` (Перейти в продавца и войти) | Выбор роли, вход, настройка первой точки; телефон входа не становится публичным автоматически. | **Уточнение под решение PO `O-PILOT` 1A (2026-12-19):** при активном `PILOT_SELLER_ALLOWLIST_MODE=allowlist` неприглашённый пользователь вместо настройки точки видит спокойный экран приглашения в пилот со ссылкой на поддержку и возвратом в поиск; приглашённый продавец проходит стандартный путь `P2-01` без изменений. |
| `P2-03.1` (Контакты точки) | Подтверждение дополнительного номера точки отдельным кодом; номер входа уже подтверждён. | **Соответствует.** `PointContactStatus` переходит на единый `resolveOtpDelivery()` (Telegram-бот без `auth.testCode` в production); `S-CONTACT-DEFAULT` (номер входа без кода) сохраняется. |
| `X-08.1` – `X-08.3` (Вход и допуск реальных пользователей) | Тестовый OTP относится только к тесту; реальная доставка, пилот и ручная помощь оператора закрывают сбои без нарушения приватности. | **Соответствует полностью.** Реальная бесплатная доставка через Telegram-бота + fail-closed запрет `testOtpDelivery` в production + аудируемая операторская выдача кода только для allowlist-продавцов. |

Несогласий с CJM нет; ограничение входа в кабинет продавца в закрытом пилоте прямо опирается на утверждённое решение PO `O-PILOT` 1A (2026-12-19).

---

## 5. Влияние на закрытые контракты (`PROJECT_RULES.md` §4)

| Закрытый контракт | Статус / влияние в P2 |
|---|---|
| `S2-auth`, `auth-otp-protection` (`v0.0.74`), `auth-otp-source-protection` (`v0.0.76`) | Политика TTL/повторов/попыток/source-лимитов, HMAC-дайджесты, `verify-otp` и `kaida_session` сохраняются полностью; заменяется только реализация порта `OtpDelivery` в production. |
| `UX1A2-auth-modal`, `login-hydration-fix` (`v0.0.145`), `pilot-legal-support-copy` (`v0.0.147`) | Focus trap, Escape, backdrop, возврат фокуса, `useSyncExternalStore`-гидратация и строка согласия `/terms` + `/privacy` сохраняются; убирается вывод `auth.testCode` вне `test`-режима, добавляется блок Telegram-доставки (`sent` / `link_required`). |
| `point-contacts-hours` + `contact-default` (`v0.0.79`) | Аддитивная замена `testOtpDelivery` в `requestPointContactCode` на единый `resolveOtpDelivery()` (как и заложено комментарием в `contact-verification.ts:12–13`); автоматическое подтверждение номера входа не меняется. |
| `operator-post-check` (`v0.0.38`+) | Сохраняется инвариант `404` для всех не-операторов на `/operator/pilot-access` и `/api/operator/pilot/**`. |
| `perf-i18n` (`v0.0.143`) | Тексты бота — строго серверные; в клиентские словари добавляется ≤ 12 коротких UI-ключей, бюджет `≤ 25 %` сохраняется. |
| `design-ag2/ag3/ag4` | Все новые состояния (`AuthModal` Telegram-блок, экран приглашения в пилот продавцов, `/operator/pilot-access`) используют токены «Светлого атмосферного стекла», `Medeo Sans`, `4/8/12/16 px`, цели ≥ 44 / 52 px; `src/app/seller/kaida.css` не изменяется. |

---

## 6. Инварианты безопасности и приватности

1. **Никаких OTP в HTTP и БД в открытом виде:** при `OTP_DELIVERY_MODE=telegram` поле `code` никогда не присутствует в JSON-ответе; при `link_required` временный код шифруется AES-256-GCM с привязкой к `(purpose, challengeId, phoneE164)` и **немедленно стирается** после первой отправки ботом или выдачи оператором.
2. **Невозможность случайного включения `test`-режима в production:** при `cookieSecure === true` режим `test` заблокирован на уровне кода (`503 AUTH_UNAVAILABLE`) и в `deploy:preflight`.
3. **Защита от перехвата чужого номера через бота:** webhook принимает контакт только из `private`-чата, строго требует `contact.user_id === message.from.id` и точного совпадения `normalizeKzPhone(contact.phone_number)` с номером, запросившим токен; токен одноразовый, хранится только его `SHA-256` дайджест.
4. **Аутентификация webhook:** `X-Telegram-Bot-Api-Secret-Token` проверяется через `timingSafeEqual`; без валидного секрета webhook fail-closed.
5. **Защита операторского fallback:** недоступен не-операторам (`404`); работает **только** для allowlist-продавцов с активным запрошенным challenge; запрещён для номеров из `OPERATOR_PHONES` (нет горизонтальной эскалации между операторами); каждая выдача пишется в неизменяемый `operator_manual_otp_events` с `Cache-Control: no-store`.
6. **Минимизация ПД и разделение доменов:** в `telegram_otp_links` хранятся только `phone_e164`, `telegram_user_id`, `telegram_chat_id` и метки времени; привязка к боту входа никогда не раскрывается в публичном API и не смешивается с `locations.telegram_username`.
7. **Никаких секретов в логах:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_WEBHOOK_SECRET`, сырой `opaque_token` и 6-значный `code` никогда не выводятся в `console.log`/`console.error`.

---

## 7. Risk flags, Acceptance criteria и План верификации

### Risk flags (`PROJECT_RULES.md` §5)
| Риск | Есть | Защита / проверка |
|---|---|---|
| DB migration | **да** | Аддитивная миграция `0040_pilot_auth_telegram_otp.sql` (только новые таблицы + `CHECK` + индексы); обязательный upgrade-тест на реальном PostgreSQL |
| Auth / Security / Privacy | **да (высокий)** | Fail-closed config guard, `timingSafeEqual` webhook secret, `contact.user_id === from.id` + exact phone match, AES-256-GCM ephemeral envelope с немедленным стиранием, запрет ручной выдачи на номера операторов и не-allowlist, immutable audit |
| Public API / Contracts | **да (аддитивно)** | Новый `POST /api/integrations/telegram/webhook`, аддитивное поле `pilotSellerAllowed` в `GET /api/seller/me`, `403 PILOT_SELLER_INVITE_ONLY` в `POST /api/seller/setup`, новая форма `delivery` для `mode: 'telegram'` |
| Concurrency | **да** | Атомарное погашение `telegram_otp_link_tokens` (`UPDATE ... WHERE delivered_at IS NULL AND operator_revealed_at IS NULL RETURNING ...`) исключает двойную отправку или гонку «бот vs оператор» |
| Presentation / Accessibility / `O-PERF-I18N` | **да** | `360 px`, `320 px + 200%`, desktop, `ru` + `kk`, 0 px overflow, цели ≥ 44 / 52 px, focus trap, `perf-i18n.spec.ts` зелёный |

### Acceptance criteria
1. При `NODE_ENV=production` и `IDENTITY_COOKIE_SECURE=true` (или пустом `IDENTITY_COOKIE_SECURE`) `testOtpDelivery` невозможно активировать даже при `OTP_DELIVERY_MODE=test`; в `telegram`-режиме ни `POST /api/auth/otp/request`, ни `POST /api/seller/points/contact-codes` никогда не содержат `code` в ответе, а `AuthModal` и `PointDetailsFields` не отображают `auth.testCode` и баннер «Тестовый режим».
2. Полный цикл Telegram OTP проходит детерминированно (через loopback Telegram stub):
   - непривязанный номер → `link_required` + `botUrl` → webhook `/start <token>` → ответ с `request_contact` → webhook с `contact` (`user_id === from.id` и точный номер) → `telegram_otp_links` создан, `code_encrypted` стёрт, бот отправил 6 цифр → ввод кода в уже открытом `AuthModal` → вход выполнен;
   - повторный вход тем же номером → мгновенная отправка `sendMessage` (`status: 'sent'`) без повторного `/start`;
   - поддельный/чужой контакт (`contact.user_id !== from.id` или другой номер), групповой чат, неверный `X-Telegram-Bot-Api-Secret-Token`, просроченный/повторный токен → отклоняются без создания связки и без отправки кода;
   - `403 Forbidden` от Telegram (бот заблокирован) → старая связка очищается и возвращается `link_required`.
3. Ручная подстраховка оператором (`/operator/pilot-access` + `POST /api/operator/pilot/manual-otp`) возвращает `404` всем не-операторам, отклоняет не-allowlist и операторские номера, однократно раскрывает активный код с записью в `operator_manual_otp_events` и стиранием `code_encrypted`, а продавец успешно входит по этому коду в уже открытом `AuthModal`.
4. При `PILOT_SELLER_ALLOWLIST_MODE=allowlist`:
   - неприглашённый пользователь свободно ищет, смотрит карточки, входит как покупатель, сохраняет избранное и отправляет исход визита;
   - при переходе в `/seller` / `/seller/points` он видит экран приглашения в пилот (`pilot-seller-invite-only`), а прямой `POST /api/seller/setup` возвращает `403 PILOT_SELLER_INVITE_ONLY`;
   - приглашённый пользователь из allowlist (и уже существующий продавец) свободно создаёт точку и работает на витрине.
5. Миграция `0040_pilot_auth_telegram_otp.sql` проходит чистую установку и upgrade-тест; `perf-i18n.spec.ts` зелёный; `0 px` overflow на `360 px` и `320 px + 200%` (`ru` + `kk`); `src/app/seller/kaida.css` не изменён.

### Seams тестирования и верификация
- **Unit (`pnpm test:unit`):** `otp-delivery.config` (матрица `NODE_ENV` × `IDENTITY_COOKIE_SECURE` × `OTP_DELIVERY_MODE` × `OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD`), шифрование/дешифрование AES-256-GCM (AAD mismatch, tampering), валидация webhook-секрета (`timingSafeEqual`) и фильтрация Telegram updates, парсинг/проверка `pilot-seller-allowlist`, `perf-i18n-dictionaries.test.ts`.
- **Integration (`pnpm test:integration`, PostgreSQL 18):** миграция `0040` (clean + upgrade), полный жизненный цикл `telegram_otp_links` / `telegram_otp_link_tokens` (включая гонку одновременной доставки ботом и раскрытия оператором — выигрывает строго один), блокировка бота `403` → перепривязка, `POST /api/operator/pilot/manual-otp` (404 не-оператору, 403 не-allowlist и номеру оператора, аудит), `POST /api/seller/setup` (`403` vs `201`), `requestPointContactCode` в `telegram`-режиме без `code`.
- **E2E (`pnpm build` + Playwright `mobile` и `desktop`):** новый `tests/e2e/pilot-auth-telegram-otp.spec.ts` (loopback Telegram stub: первый вход через deep-link + webhook, повторный вход, подтверждение номера точки, ручная выдача оператором на `/operator/pilot-access`, экран `pilot-seller-invite-only` для неприглашённого покупателя + открытый поиск/избранное, `360 px` и `320 px + 200%` + 2x-скриншоты для приёмки PO) + полная регрессия существующего E2E-набора.
- **Финальный gate:** `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build`, Playwright E2E, ручная приёмка PO по 2x-скриншотам, независимый **KAIDA Controller**, зелёный branch CI, merge и чекпоинт-тег.

---

## 8. Утверждённые решения PO (2026-12-19)

Все базовые решения Шага 4 и прикладные детали P2 утверждены PO 2026-12-19 (**1A, 2A, 3A, 4B**):

1. **Управление списком 10–30 пилотных продавцов (`O-PILOT` 1A) — принято `1A`:**
   - Хранить allowlist в БД (`pilot_seller_allowlist`) с простым экраном «Добавить / убрать номер» в `/operator/pilot-access` (плюс поддержка начального списка из env `PILOT_SELLER_PHONES`).
2. **Границы ручной выдачи кода оператором (`O-AUTH` + `O-PILOT` 3A) — принято `2A`:**
   - Ручная выдача кода оператором работает **только** для приглашённых продавцов из allowlist (и уже созданных продавцов пилота); запрещена для произвольных покупателей и запрещена для номеров операторов; для не-операторов маршрут и API возвращают строгий `404`.
3. **Подтверждение дополнительного номера торговой точки (`PointDetailsFields`) — принято `3A`:**
   - Номер входа по-прежнему подтверждается автоматически без кода (`S-CONTACT-DEFAULT`). Дополнительный номер точки подтверждается через Telegram-бота KAIDA, а при отсутствии Telegram доступна та же аудируемая подстраховка оператором для допущенных продавцов.
4. **Порядок доставки — принято `4B`:**
   - Полная реализация на `slice/pilot-auth-telegram-otp`, локальная верификация и независимая проверка KAIDA Controller перед commit / push / PR / merge.

---

## 9. Закрытие

- **Статус:** `CLOSED` (2026-12-19)
- **PR:** `#348` (`slice/pilot-auth-telegram-otp` → `main`)
- **Final head SHA:** `bca7499b1df91bd7f0efe1c753edf274f8b5632d`
- **Merge SHA (`main`):** `c3fcd531af6102667203643ffe78fdf6a1373e74`
- **Branch CI (PR #348):** `verify` (`50458430051` push, `50458470508` PR attempt 2 after single unrelated timeout flake on `seller-text-journey.spec.ts:153`), `Analyze JavaScript / TypeScript` (`50458470501`), `CodeQL`, `Review dependency changes` (`50458470546`) — все PASS.
- **Merged-main CI (`c3fcd53`):** `KAIDA verify` `50462173110` PASS (attempt 2 after single unrelated `ux1a-app-shell.spec.ts:42` style-load flake); `CodeQL` `50462173118` PASS.
- **Annotated checkpoint tag (`origin`):** `v0.0.148-pilot-auth-telegram-otp` на `c3fcd531af6102667203643ffe78fdf6a1373e74` (проверен на `origin` через `git ls-remote --tags origin`).
- **Независимый аудит KAIDA Controller:** PASS (после закрытия 2 pre-PR блокеров и повторной проверки).
- **Миграция БД:** аддитивная `drizzle/migrations/0040_pilot_auth_telegram_otp.sql` (`telegram_otp_links`, `telegram_otp_link_tokens`, `operator_manual_otp_events`, `pilot_seller_allowlist`), проверена на clean + upgrade.
- **Закрытый объём:** бесплатная доставка OTP через Telegram-бота KAIDA (`O-AUTH`, 0 ₸, AES-256-GCM ephemeral envelope с немедленным стиранием, `timingSafeEqual` webhook, `contact.user_id === from.id` + exact phone match), fail-closed отключение `testOtpDelivery` / `auth.testCode` в production для входа и подтверждения контактов точки (`O-PRELAUNCH-COPY` закрыт полностью), аудируемая ручная подстраховка оператором и DB/env allowlist пилотных продавцов на `/operator/pilot-access` (`O-PILOT`, покупательский контур полностью открыт).
- **Явные отложенные границы:** платный SMS-провайдер и `O-OTP-AUTOFILL` остаются отложенными до появления бюджета / широкого запуска; периметр Caddy (`X-Kaida-Client-IP`), rate-limits публичных POST и расписания очистки/ротации (`O-ABUSE`, `O-D0-ORG`) вынесены в **P3 (`pilot-perimeter-retention`)**. Новой работы в P2 нет.
