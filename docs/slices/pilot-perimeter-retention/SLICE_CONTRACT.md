# P3 (`pilot-perimeter-retention`) — Периметр Caddy (`X-Kaida-Client-IP`), базовые лимиты публичных POST и расписания хранения/ротации — Slice Contract

- **Статус:** `CLOSED — PO 2026-12-19 (1A, 2B), v0.0.149-pilot-perimeter-retention`
- **База:** `main` `6f829a0` (PR #349 — закрытие P2; последний чекпоинт-тег `v0.0.148-pilot-auth-telegram-otp` на `c3fcd53`)
- **Покрываемые ID:** `O-ABUSE` (1A + 2A — прямой Caddy на VPS в КЗ, перенос `X-Kaida-Client-IP` и включение `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy`, базовые серверные лимиты на публичные POST, сроки хранения: 24 ч OTP-IP, 30 дней логи, 14–30 дней бэкапы, 90 дней события поиска/кликов, 1 год жалобы и журнал снятий), `O-D0-ORG` (расписание ежедневных `search-events:purge` и `buyer-action-events:purge` + управляемое снятие блокировки `organic` в preflight) — `EXECUTION_PLAN.md` §4, §4.1, §4.2, §5.1, §5.2
- **Бюджет и зависимости:** **0 ₸** (`O-PAID-INFRA`, `PROJECT_RULES.md` §10.1) — без платных WAF/CDN/Redis/SaaS; один процесс Next.js + PostgreSQL 18 + Caddy на VPS в КЗ
- **Влияние на UI / i18n / БД:** **0 изменений UI, `src/app/seller/kaida.css`, клиентских словарей (`O-PERF-I18N`) и схемы БД (0 миграций)**

---

## 1. Задача пользователя и цели slice

Завершающий технический slice подготовки к закрытому пилоту (решения PO 2026-12-19: `O-ABUSE` 1A + 2A, `O-D0-ORG` 2A):
1. **Защищённый периметр прямого VPS (`O-ABUSE` 1A):** перенести проверенный в `v0.0.76` механизм доверенного IP клиента (`X-Kaida-Client-IP {http.request.remote.host}` со сбросом поддельных `Forwarded` / `X-Forwarded-For` / `X-Real-IP`) в `ops/deployment/Caddyfile`, подключить непрерывный `otp-source:maintenance worker` в `ops/deployment/docker-compose.yml` и валидировать конфигурацию `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy` в `deploy:preflight` — не нарушая `perf-photos` (`v0.0.142`) и R3 локальную проверку TLS.
2. **Базовые серверные rate-limits на незащищённые публичные POST (`O-ABUSE` 1A):** защитить `POST /api/search`, `POST /api/offers/[id]/action-events` и `POST /api/offers/[id]/visit-outcome` (а также запись событий в `GET /api/search?intent=...`) от бот-накрутки и флуда по HMAC-хэшированному источнику без хранения сырых IP и без влияния на нормальных покупателей и продавцов.
3. **Соблюдение всех сроков хранения данных (`O-ABUSE` 2A + `O-D0-ORG`):**
   - хэши IP входа — **24 ч** (непрерывный `pnpm otp-source:maintenance worker` каждые 5 мин в Compose);
   - события поиска и кликов — **90 дней** (ежедневные `pnpm search-events:purge` и `pnpm buyer-action-events:purge` по расписанию → разблокировка `SEARCH_EVENTS_ORIGIN=organic` и `BUYER_ACTION_EVENTS_ORIGIN=organic`);
   - жалобы (`offer_reports`) и журнал снятий (`offer_card_removals`) — **1 год (365 дней)** (новая безопасная CLI-команда `pnpm moderation:purge`);
   - логи — **30 дней** (ротация в Caddy, Docker logging driver и `logrotate`);
   - бэкапы БД и фото — **14–30 дней** с ротацией (готовый скрипт поверх неизменного R2 `pnpm backup:create`, никогда не удаляющий последнюю валидную копию).
4. **Готовые к установке артефакты для Linux VPS (`Q-SCHEDULER`):** юниты `systemd` (`.service` + `.timer`), альтернатива `cron`, шаблон `logrotate`, скрипт проверки конфигурации/dry-run и краткий runbook `docs/ops/PILOT_PERIMETER_RETENTION.md`.

---

## 2. Архитектура и объём (Scope)

### 2.1 Периметр Caddy и `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy` (`ops/deployment/`)
- **`ops/deployment/Caddyfile` (и шаблон `ops/deployment/Caddyfile.vps` для боевого домена с авто-HTTPS):**
  - Полностью сохраняет блок `perf-photos` (`GET`/`HEAD` для `/media/photos/<uuid>/(display|thumb)` из read-only `/srv/public-photos`, оригинал `PHOTO_STORAGE_DIR` никогда не монтируется в Caddy).
  - В **обоих** блоках `reverse_proxy app:3000` (fallback фото и общий обработчик) выставляет реальный IP прямого подключения и удаляет заголовки, которые клиент мог подделать:
    ```caddy
    reverse_proxy app:3000 {
        header_up X-Kaida-Client-IP {http.request.remote.host}
        header_up -Forwarded
        header_up -X-Forwarded-For
        header_up -X-Real-IP
    }
    ```
    Заголовки `Host` и `X-Forwarded-Proto` сохраняются стандартно для корректной работы `sameOrigin(request)` и `Secure`-cookie.
  - Добавляет базовые заголовки безопасности (`X-Content-Type-Options nosniff`, `Referrer-Policy strict-origin-when-cross-origin`, `X-Frame-Options DENY`), безопасный предел тела запроса `16MB` (выше продуктового лимита фото `15 MiB` из `tls.spec.ts`) и ротацию access-логов Caddy (`roll_size 50MiB`, `roll_keep 30`, `roll_keep_for 720h` = 30 дней).
  - В `Caddyfile.vps` — готовый блок для боевого домена (`{$KAIDA_PUBLIC_DOMAIN}`) с автоматическим Let's Encrypt TLS и явным комментарием: **Cloudflare допускается только в режиме DNS-only (серое облако)**; включение CDN-проксирования потребует отдельного доверенного списка IP и проверки (`AUTH_OTP_SOURCE.md`).
- **`ops/deployment/docker-compose.yml` и `ops/deployment/env.template`:**
  - В `x-app-environment` добавляются переменные:
    - `IDENTITY_OTP_SOURCE_PROTECTION` (default `off` в локальном R3, `trusted-proxy` в пилотном VPS);
    - `IDENTITY_OTP_SOURCE_INGRESS` (`isolated-proxy`);
    - `IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX` (отдельный 64-hex секрет, не совпадающий с `IDENTITY_OTP_HMAC_SECRET_HEX`);
    - `IDENTITY_OTP_SOURCE_KEY_GENERATION` (например, `pilot-2026-12`);
    - `BUYER_ACTION_EVENTS_ORIGIN` (default `dev`; `organic` только после проверки расписания `purge`);
    - `PURGE_SCHEDULER_VERIFIED` (`yes` только после установки и dry-run проверки расписания);
    - `PUBLIC_RATE_LIMIT_MODE` (`off` в dev/CI, `trusted-proxy` на пилотном VPS);
    - `MODERATION_RETENTION_DAYS` (default `365`).
  - Добавляется сервис `otp-source-cleanup` (профиль `source-protection`, образ `kaida-tools`, `restart: unless-stopped`, команда `node node_modules/tsx/dist/cli.mjs src/cli/otp-source-maintenance.ts worker`, `healthcheck` через `otp-source:maintenance health`), плюс ограничение логов контейнеров (`logging: driver: json-file, max-size: "10m", max-file: "3"`).
  - Добавляется оверлей `ops/deployment/docker-compose.vps.yml` для боевого VPS: снимает публикацию порта `app` на хост (`ports: !reset []`), оставляя единственный вход через Caddy (`80`/`443`) с `Caddyfile.vps`, и включает `otp-source-cleanup` по умолчанию. Локальный R3-стек (`docker-compose.yml` + `docker-compose.tls-check.yml`) остаётся полностью совместимым.
- **`ops/deployment/preflight-rules.ts` и `ops/deployment/preflight.ts`:**
  - Проверяет согласованность `IDENTITY_OTP_SOURCE_PROTECTION`: при `trusted-proxy` требует `IDENTITY_OTP_SOURCE_INGRESS=isolated-proxy`, валидный 64-hex `IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX`, отличный от `IDENTITY_OTP_HMAC_SECRET_HEX`, и валидный `IDENTITY_OTP_SOURCE_KEY_GENERATION`.
  - Проверяет `PUBLIC_RATE_LIMIT_MODE`: допускает `off` | `trusted-proxy`; в `trusted-proxy` предупреждает, если `IDENTITY_OTP_SOURCE_PROTECTION !== 'trusted-proxy'`.
  - Для `SEARCH_EVENTS_ORIGIN=organic` и `BUYER_ACTION_EVENTS_ORIGIN=organic`: **отказывает fail-closed**, пока не задано `PURGE_SCHEDULER_VERIFIED=yes` (подтверждение установки и проверки расписания ежедневного `purge` по `O-D0-ORG`); при `PURGE_SCHEDULER_VERIFIED=yes` разрешает `organic` с информационной записью `info`.
  - В `preflight.ts` (online): если `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy`, проверяет `sourceWorkerHealthy(db, config)` и выдаёт `warn`/`error` при несвежем heartbeat воркера очистки.
  - Актуализирует устаревшие упоминания `Test OTP` в сообщениях `private-test` в `preflight-rules.ts`.

### 2.2 Базовые серверные лимиты на публичные POST (`O-ABUSE` 1A)
- **Аудит публичных POST-эндпоинтов в `src/app/api/`:**
  - `POST /api/auth/otp/request` — уже защищён `v0.0.74` (по телефону) + `v0.0.76` (20 / 15 мин на источник `X-Kaida-Client-IP`). Не изменяется.
  - `POST /api/integrations/telegram/webhook` — защищён 32+ секретом `X-Telegram-Bot-Api-Secret-Token` (`timingSafeEqual`). Не изменяется.
  - `POST /api/reports` — требует авторизацию (`401`) и имеет БД-квоту `5 / 24 ч` на пользователя. Не изменяется.
  - **Незащищённые публичные POST, закрываемые в P3:**
    1. `POST /api/search` (геопоиск + запись `search_events`): сейчас без IP-лимита.
    2. `POST /api/offers/[id]/action-events` (`buyer_action_events`, гостевой `sendBeacon`): сейчас только `sameOrigin` и `maxPendingWrites=3`.
    3. `POST /api/offers/[id]/visit-outcome` (`visit_outcomes`, гостевую cookie-квоту бот легко обходит сбросом `kaida_visitor`): сейчас без IP-лимита.
  - Дополнительно: в `GET /api/search?intent=...` при превышении лимита событий поиска от одного источника сам поиск продолжает возвращать `200` (без деградации UX), но запись шумного `search_events` пропускается.
- **Реализация (`src/modules/perimeter/public-rate-limit.ts`):**
  - Компактный in-memory скользящий/фиксированный счётчик с жёсткой верхней границей числа ключей (`MAX_BUCKETS = 10 000`) и автоочисткой просроченных окон (защита от утечки памяти при распределённом сканировании, 0 внешних зависимостей, 0 миграций БД — соответствует однопроцессной архитектуре KAIDA `DEPLOYMENT.md`).
  - Ключ бакета — `HMAC-SHA256(key, scope + '\0' + normalizeSourceIp(x-kaida-client-ip))`, где `key` берётся из `IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX` (или эфемерных 32 случайных байт процесса, если source secret не задан). **Сырые IP никогда не хранятся и не логируются.**
  - Управление: `PUBLIC_RATE_LIMIT_MODE=off` (по умолчанию в dev/Playwright CI, чтобы 565 E2E-тестов с `127.0.0.1` оставались на 100% детерминированными) | `trusted-proxy` (боевой VPS за Caddy). Если `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`, но заголовок `X-Kaida-Client-IP` отсутствует/невалиден, используется общий консервативный fallback-бакет `missing-ip` (не ломает запрос, но ограничивает обход).
  - **Пороги (недостижимые для обычного человека, останавливают ботов и накрутку):**
    - `POST /api/search`: `60 запросов / 60 с` на источник → `429 { error: { code: 'RATE_LIMITED', message: 'Слишком много запросов. Попробуйте через несколько секунд.' } }` + `Retry-After` + `Cache-Control: no-store`.
    - `GET /api/search` (только запись `search_events` при `intent`): `30 событий / 60 с` на источник → при превышении ответ `200` с выдачей отдаётся нормально, но `recordIntentionalSearch` пропускается (защита аналитики `organic` от скраперов без вреда покупателю).
    - `POST /api/offers/[id]/action-events`: `40 запросов / 60 с` на источник → `429 { error: { code: 'RATE_LIMITED' } }` + `Retry-After` + `Cache-Control: no-store` (в браузере `sendBeacon` работает фоново и не мешает переходу в маршрут/контакт; ботам-скриптам возвращается явный `429` без записи в БД).
    - `POST /api/offers/[id]/visit-outcome`: `15 запросов / 15 мин` на источник для гостей и `30 запросов / 15 мин` для авторизованных пользователей (поверх существующей 24-часовой БД-квоты `visit_outcomes`) → `429 { error: { code: 'RATE_LIMITED' } }` + `Retry-After` + `Cache-Control: no-store`.

### 2.3 Хранение жалоб и журнала снятий — 1 год (`O-ABUSE` 2A)
- Новая CLI-команда `pnpm moderation:purge` (`src/cli/purge-moderation-records.ts`, модуль `src/modules/moderation/application/purge-moderation-records.ts`), повторяющая проверенный паттерн `purge-search-events.ts` и `purge-buyer-action-events.ts`:
  - Параметры: `--dry-run`, переменная `MODERATION_RETENTION_DAYS` (по умолчанию `365`, диапазон `30..3650`).
  - **Строгие инварианты целостности и приватности:**
    1. **Открытые жалобы (`closed_at IS NULL`) не удаляются никогда.** Удаляются только закрытые `offer_reports` с `closed_at < now - retentionDays`. Связанные `offer_report_photos` и `offer_report_receipts` удаляются каскадно по существующим FK; `visit_outcomes.report_id` обнуляется автоматически по существующему `ON DELETE SET NULL` (история рейтинга продавца не ломается).
    2. **Активные снятия карточек (`restored_at IS NULL AND cleared_at IS NULL`) не удаляются никогда.** Удаляются только завершённые `offer_card_removals` с `COALESCE(restored_at, cleared_at) < now - retentionDays`, на которые больше не ссылается ни одна оставшаяся строка `offer_reports.moderation_id`.
    3. **Файлы в `PHOTO_STORAGE_DIR` и таблица `photos` не удаляются** — полностью сохраняется инвариант неизменяемости фото для R2 backup/restore (`BACKUP_RESTORE.md` §2).
    4. Команда печатает **только агрегированные счётчики** (`reportsDeleted`, `removalsDeleted`, `oldestRemainingDays`) — без текстов жалоб, телефонов и ID пользователей.
  - **0 миграций БД:** все необходимые столбцы (`offer_reports.closed_at`, `offer_card_removals.restored_at`, `offer_card_removals.cleared_at`) уже существуют в схеме.

### 2.4 Расписания (`systemd` + `cron`), ротация логов и бэкапов, smoke-check и runbook
- **`ops/deployment/schedules/systemd/`:**
  - `kaida-purge-daily.service` + `kaida-purge-daily.timer` (`03:15` ежедневно, `Persistent=true`): последовательно запускает в контейнере `tools`:
    1. `pnpm search-events:purge` (90 дней);
    2. `pnpm buyer-action-events:purge` (90 дней);
    3. `pnpm moderation:purge` (365 дней).
  - `kaida-backup-daily.service` + `kaida-backup-daily.timer` (`04:00` ежедневно, `Persistent=true`): вызывает `ops/deployment/scripts/rotate-backups.sh`.
- **`ops/deployment/schedules/cron/kaida-maintenance.cron`:** полная эквивалентная конфигурация `cron` для серверов без `systemd`.
- **`ops/deployment/schedules/logrotate/kaida`:** ротация хостовых логов задач очистки и бэкапов (`daily`, `rotate 30`, `compress`, `delaycompress`, `missingok`, `notifempty`).
- **`ops/deployment/scripts/rotate-backups.sh`:**
  - Вызывает существующий `pnpm backup:create` (не меняя R2-формат и guards!) в каталог `<KAIDA_BACKUP_ROOT>/kaida-backup-<YYYYMMDD-HHMMSS>` (вне рабочей копии репозитория).
  - После успешного создания (только при наличии `manifest.json`!) удаляет старые подкаталоги `kaida-backup-*` старше `KAIDA_BACKUP_RETENTION_DAYS` (14–30 дней, см. Решение 1), **гарантированно сохраняя минимум 1 последний валидный bundle с `manifest.json`** даже при серии сбоев, поддерживает `--dry-run` и не печатает секреты.
- **`ops/deployment/scripts/verify-perimeter-retention.ts` (`pnpm deploy:verify-retention`):**
  - Единая проверка готовности к включению `organic` и `trusted-proxy`: запускает `--dry-run` для всех 3 purge-команд (`search-events`, `buyer-action-events`, `moderation`), проверяет `deploy:preflight` и (если `trusted-proxy` включён) `otp-source:maintenance health`.
- **`docs/ops/PILOT_PERIMETER_RETENTION.md`:** короткий пошаговый runbook для оператора VPS в КЗ: настройка DNS-only в Cloudflare, запуск `docker-compose.vps.yml`, установка `systemd` таймеров (или `cron`) и `logrotate`, первичная проверка `pnpm deploy:verify-retention`, включение `PURGE_SCHEDULER_VERIFIED=yes` + `SEARCH_EVENTS_ORIGIN=organic` + `BUYER_ACTION_EVENTS_ORIGIN=organic`, напоминание про `otp-source:maintenance quarantine` после любого R2 restore.

---

## 3. Вне границ slice (Explicit out of scope)

- Покупка/аренда VPS, домена, DNS-настройка и деплой на живой сервер (`O-PAID-INFRA`).
- Подключение проксирования Cloudflare / внешнего WAF / Redis / Kubernetes (по решению PO `O-ABUSE` 1A — прямой Caddy на VPS; проксирование позже при необходимости).
- Физическое удаление файлов фотографий из `PHOTO_STORAGE_DIR` (`S-PHOTO-CLEANUP` требует отдельного пересмотра R2).
- Изменения пользовательского интерфейса, `src/app/seller/kaida.css`, клиентских словарей (`buyer.*.ts`, `seller.*.ts`), схемы БД и логики OTP/allowlist из P2.
- Автоматический расчёт D1-агрегатов Demand (только разблокировка безопасного сбора `organic` для P3/пилота).

---

## 4. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `6f829a0`.

| Шаг CJM | Поведение в карте пути | Что делает P3 и соответствие |
|---|---|---|
| `P1-01.1`, `P1-02.2`, `P1-02.3` (Свободный поиск покупателя) | Гость ищет товар, исправляет запрос, возвращается к выдаче без лишних барьеров. | **Соответствует.** Порог `POST /api/search` (60/мин на источник) недостижим для обычного покупателя; `GET /api/search` вообще никогда не блокируется (при бот-флуде отключается только запись `search_events`). |
| `P1-07.1`, `P1-07.2` (Контакт и маршрут) | Покупатель открывает маршрут (2ГИС) или телефон/WhatsApp из выдачи или B08. | **Соответствует.** `GET /api/offers/[id]/route` и внешние ссылки `tel:` / `wa.me` не ограничиваются; лимит `POST /api/offers/[id]/action-events` (40/мин) касается только фонового `sendBeacon` учёта событий. |
| `P1-14.1` – `P1-14.3` (Исход визита: «Всё совпало» / «Есть проблема») | Гость и вошедший покупатель отмечают исход в 1–2 тапа; защита от накрутки сохраняет честность рейтинга. | **Соответствует.** Порог `15 / 15 мин` (гости) и `30 / 15 мин` (авторизованные) на источник не мешает реальным визитам, но закрывает тривиальный обход гостевой квоты сбросом `kaida_visitor`. |
| `P1-16.1`, `X-08.1` – `X-08.3` (Вход и допуск реальных пользователей) | Реальная защита от злоупотреблений, честные данные и приватность при допуске реальных людей. | **Соответствует полностью.** В `ops/deployment/` перенесён доверенный `X-Kaida-Client-IP` + `otp-source:maintenance worker` (24 ч), защищены публичные POST, оформлены расписания всех сроков хранения (`O-ABUSE` 1A + 2A) и безопасный допуск `organic` (`O-D0-ORG`). |
| `P2-18` (Сводка интереса покупателей), `X-02.1` (Спрос) | Сводка и спрос опираются только на чистые `organic`-события, а не на тестовый или бот-трафик. | **Соответствует.** Ежедневные `purge` (90 дней) и защита `action-events` / `search_events` от флуда позволяют честно включить `organic` в пилотном окружении. |
| `X-03.1`, `X-03.2` (Жалоба, расследование и снятие карточки) | Снимок и решение оператора сохраняются для разбора и аудита. | **Соответствует.** `pnpm moderation:purge` хранит закрытые жалобы и завершённые снятия ровно 1 год (365 дней), никогда не удаляя открытые жалобы, активные снятия и оригиналы фото. |

Несогласий с CJM нет; обычные сценарии покупателя и продавца не меняются.

---

## 5. Влияние на закрытые контракты (`PROJECT_RULES.md` §4)

| Закрытый контракт | Статус / влияние в P3 |
|---|---|
| `auth-otp-source-protection` (`v0.0.76`) | Логика и SQL-таблицы не изменяются; существующий механизм `trusted-proxy` + `X-Kaida-Client-IP` + `otp-source:maintenance worker` интегрируется в `ops/deployment/` и проверяется в `deploy:preflight`. |
| `r3-deployment-preparation` (`v0.0.73`) и `perf-photos` (`v0.0.142`) | `ops/deployment/Caddyfile` сохраняет все правила `perf-photos` (`/srv/public-photos` read-only) и локальную R3-проверку (`https://localhost:8443`, `15 MiB` фото); боевая VPS-конфигурация выделена в аддитивные `Caddyfile.vps` и `docker-compose.vps.yml`. |
| `backup-restore` (R2, `v0.0.64`) | Формат bundle, guards и неизменяемость `PHOTO_STORAGE_DIR` не изменяются; `rotate-backups.sh` работает строго поверх `pnpm backup:create` и никогда не удаляет последнюю валидную копию. |
| `s15c-d0-search-demand-events` (`v0.0.61`) и `buyer-action-events` (`v0.0.99`) | Существующие CLI `search-events:purge` и `buyer-action-events:purge` не ломаются; добавляется расписание (`systemd`/`cron`), лимиты защиты от бот-флуда и управляемое снятие блока `organic` в `preflight-rules.ts` по `PURGE_SCHEDULER_VERIFIED=yes`. |
| `buyer-offer-reports` (`v0.0.75`), `operator-post-check` (`v0.0.38`), `visit-outcome` (`v0.0.98`), `seller-rating` (`v0.0.113`/`v0.0.127`) | `moderation:purge` удаляет только закрытые жалобы и завершённые снятия старше 365 дней; `visit_outcomes` и рейтинг (180-дневное окно) сохраняют ссылочную целостность через `ON DELETE SET NULL`. |
| `perf-i18n` (`v0.0.143`) и `design-ag*` | Клиентские словари, CSS и UI-компоненты не затрагиваются. |

---

## 6. Risk flags, Acceptance criteria и План верификации

### Risk flags (`PROJECT_RULES.md` §5)
| Риск | Есть | Защита / проверка |
|---|---|---|
| Security / Proxy trust / IP spoofing | **да (высокий)** | `Caddyfile` и `Caddyfile.vps` безусловно перезаписывают `X-Kaida-Client-IP` из `{http.request.remote.host}` и удаляют `Forwarded`, `X-Forwarded-For`, `X-Real-IP`; `docker-compose.vps.yml` не публикует порт `app`; `preflight-rules` требует разные секреты OTP и source HMAC |
| Data retention / Accidental deletion | **да (высокий)** | `moderation:purge` никогда не удаляет `closed_at IS NULL` и активные `offer_card_removals` (`restored_at IS NULL AND cleared_at IS NULL`), уважает FK `offer_reports.moderation_id`, не трогает `photos` / `PHOTO_STORAGE_DIR`; `rotate-backups.sh` никогда не удаляет последнюю валидную копию с `manifest.json` |
| Rate-limit false positives / Memory DoS | **да (средний)** | Пороги с кратным запасом для реальных пользователей; `PUBLIC_RATE_LIMIT_MODE=off` в dev/CI; жёсткий потолок `MAX_BUCKETS = 10 000` с очисткой просроченных окон; в `GET /api/search` блокируется только запись события, не сам поиск |
| Ops / Deployment drift (`R3`, `perf-photos`) | **да (средний)** | Валидация синтаксиса обоих Caddyfile (`caddy validate`), unit-тесты `deployment-preflight.test.ts`, сохранение всех существующих R3 и `perf-photos` проверок |
| DB migration / UI / i18n | **нет** | 0 миграций БД, 0 правок UI/CSS/словарей |

### Acceptance criteria
1. `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps` проходят валидацию синтаксиса Caddy (`caddy validate`), сохраняют блок `perf-photos` (`/srv/public-photos`) и перезаписывают `X-Kaida-Client-IP {http.request.remote.host}` со сбросом `-Forwarded`, `-X-Forwarded-For`, `-X-Real-IP` на каждом `reverse_proxy app:3000`.
2. `ops/deployment/preflight-rules.ts` проверяет:
   - при `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy` — обязательность `isolated-proxy`, 64-hex `IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX` (отличного от `IDENTITY_OTP_HMAC_SECRET_HEX`) и валидного `IDENTITY_OTP_SOURCE_KEY_GENERATION`;
   - при `SEARCH_EVENTS_ORIGIN=organic` или `BUYER_ACTION_EVENTS_ORIGIN=organic` — fail-closed ошибку без `PURGE_SCHEDULER_VERIFIED=yes` и прохождение с `PURGE_SCHEDULER_VERIFIED=yes`.
3. При `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`:
   - `POST /api/search`, `POST /api/offers/[id]/action-events` и `POST /api/offers/[id]/visit-outcome` пропускают нормальную активность покупателя и возвращают `429 RATE_LIMITED` + `Retry-After` + `Cache-Control: no-store` при превышении порога с одного источника (независимо от сброса `kaida_visitor` cookie!);
   - `GET /api/search?intent=submit` при превышении порога продолжает возвращать `200`, но не пишет шумные строки в `search_events`;
   - ни сырой IP, ни секрет нигде не сохраняются и не логируются; при `PUBLIC_RATE_LIMIT_MODE=off` все существующие 565 E2E-тестов проходят без изменений.
4. `pnpm moderation:purge` (на реальном PostgreSQL 18):
   - в `--dry-run` ничего не удаляет и возвращает точные счётчики;
   - удаляет закрытые `offer_reports` старше `MODERATION_RETENTION_DAYS` (365 дн.) вместе с каскадными `offer_report_photos`/`offer_report_receipts`, обнуляя `visit_outcomes.report_id` без удаления `visit_outcomes` и `photos`;
   - никогда не удаляет открытые `offer_reports` (`closed_at IS NULL`);
   - удаляет завершённые `offer_card_removals` старше 365 дн., если на них нет оставшихся ссылок из `offer_reports`, и никогда не удаляет активные снятия (`restored_at IS NULL AND cleared_at IS NULL`).
5. Готовые шаблоны `systemd` (`.service`/`.timer`), `cron`, `logrotate`, `rotate-backups.sh` (проверен на временной директории с `--dry-run` и с сохранением последней копии), `pnpm deploy:verify-retention` и runbook `docs/ops/PILOT_PERIMETER_RETENTION.md` присутствуют, согласованы с `ops/deployment/docker-compose.yml` и `docker-compose.vps.yml` и не содержат секретов.

### Seams тестирования и верификация
- **Unit (`pnpm test:unit`):**
  - `tests/unit/public-rate-limit.test.ts`: окна, сброс по времени, HMAC-нормализация IPv4/IPv6-mapped IP, `MAX_BUCKETS` eviction, `off` vs `trusted-proxy`, fallback при отсутствии заголовка, 0 сырых IP в ключах/ошибках;
  - расширенный `tests/unit/deployment-preflight.test.ts`: матрица `IDENTITY_OTP_SOURCE_PROTECTION`, запрет совпадения OTP и source HMAC секретов, `organic` с/без `PURGE_SCHEDULER_VERIFIED=yes`, `BUYER_ACTION_EVENTS_ORIGIN`, `PUBLIC_RATE_LIMIT_MODE`;
  - статическая проверка `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps` (наличие `header_up X-Kaida-Client-IP`, `-Forwarded`, `-X-Forwarded-For`, `-X-Real-IP`, `perf-photos` блока и ротации логов 720h).
- **Integration (`pnpm test:integration`, PostgreSQL 18):**
  - `tests/integration/pilot-perimeter-retention.test.ts`:
    - `purgeModerationRecords`: `--dry-run`, удаление закрытых жалоб >365 дн., сохранение открытых жалоб и жалоб <365 дн., каскад `offer_report_photos`/`offer_report_receipts`, сохранность `visit_outcomes` (`report_id = NULL`) и `photos`, удаление завершённых `offer_card_removals` >365 дн. vs сохранение активных и ссылаемых снятий;
    - route-level тесты `POST /api/search`, `GET /api/search?intent=submit`, `POST /api/offers/[id]/action-events`, `POST /api/offers/[id]/visit-outcome` (включая попытку обхода со сбросом `kaida_visitor` cookie с одного `X-Kaida-Client-IP` → `429` + `Retry-After`).
- **Ops / Config verification:**
  - `caddy validate` (через Docker образ Caddy из `docker-compose.tls-check.yml`) для `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps`;
  - тест `rotate-backups.sh` на временном каталоге (`--dry-run`, удаление >14 дней, сохранность последней валидной копии с `manifest.json`);
  - `pnpm deploy:verify-retention` (dry-run всех 3 purge + preflight).
- **Финальный gate:** `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build`, полный Playwright E2E (без регрессий), независимый **KAIDA Controller**, зелёный branch CI, merge и чекпоинт-тег `v0.0.149-pilot-perimeter-retention`.

---

## 7. Утверждённые решения PO (2026-12-19: 1A, 2B)

1. **Срок хранения ежедневных бэкапов по умолчанию (`O-ABUSE` 2A: «14–30 дней с ротацией») — принято `1A`:**
   - **1A (утверждено):** **14 дней** по умолчанию (`KAIDA_BACKUP_RETENTION_DAYS=14`, настраивается в пределах 14–30 дней через env; последняя валидная копия с `manifest.json` никогда не удаляется).
   - ~~1B: 30 дней по умолчанию.~~
2. **Порядок доставки P3 — принято `2B`:**
   - ~~2A: остановиться до commit / push / PR.~~
   - **2B (утверждено):** полная реализация на `slice/pilot-perimeter-retention`, локальная верификация и независимый аудит KAIDA Controller, и при PASS — полный цикл commit / push / PR / зелёный CI / merge / чекпоинт-тег `v0.0.149-pilot-perimeter-retention` + docs closure PR.

---

## 8. Закрытие

- **Статус:** `CLOSED` (2026-12-19)
- **PR:** `#350` (`slice/pilot-perimeter-retention` → `main`)
- **Final head SHA:** `251d281a74dcfb256a6e509c9c320e9d1dd4bde0`
- **Merge SHA (`main`):** `8284d487e688102cb0fc65d59af930b1812eb4df`
- **Independent KAIDA Controller:** PASS (после устранения 3 пред-PR блокеров в VPS-скриптах).
- **Local & Ops proof:** 598 integration tests PASS (PostgreSQL 18), 44 deployment preflight unit tests + `public-rate-limit` unit tests PASS, `caddy validate` PASS для `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps`, Linux bash проверка `ops/deployment/scripts/rotate-backups.sh` PASS.
- **Branch CI (PR #350):** `verify` (`50482732448` PR, `50482709202` push), `Analyze JavaScript / TypeScript` (`50482732470`), `CodeQL`, `Review dependency changes` (`50482732496`) — все PASS с первой попытки.
- **Merged-main CI (`8284d48`):** `KAIDA verify` `50484932141` PASS (attempt 2 after single unrelated `read ECONNRESET` keep-alive flake in `offer-price-unit.spec.ts:137`); `CodeQL` `50484932103` PASS.
- **Annotated checkpoint tag (`origin`):** `v0.0.149-pilot-perimeter-retention` на `8284d487e688102cb0fc65d59af930b1812eb4df` (проверен на `origin` через `git ls-remote --tags origin`).
- **Остаточный live-ops scope:** фактическая аренда VPS, настройка DNS-only и запуск `docker-compose.vps.yml` + `systemd`/`cron` остаются в `O-PAID-INFRA` до выделения бюджета.
