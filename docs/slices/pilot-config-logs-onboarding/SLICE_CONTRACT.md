# PH3 (`pilot-config-logs-onboarding`) — Боевая конфигурация пилота (`BUYER_REPORTS_LOCAL_TESTING=1`, обязательный `trusted-proxy`, Web Push VAPID), приватность логов и HSTS в Caddy, регистрация вебхука Telegram и импорт адресов Алматы — Slice Contract

- **Статус:** `CLOSED` (`v0.0.157-pilot-config-logs-onboarding`, PR #365, merge `0ef6c68`)
- **База:** `main` @ `2cbbc7b` (`v0.0.156-pilot-db-roles-pool-backups`), ветка `slice/pilot-config-logs-onboarding`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH3** из предпилотной очереди `PH1 → PH6` (решения PO 2026-12-20, включая решение №3 «включаем» по бесплатным браузерным Web Push напоминаниям)
- **Покрываемые ID и находки аудита:** `O-PILOT`, `O-ABUSE`, `O-AUTH`, `O-ADDR-IMPORT` (находки аудита №5, №6, №7, №11, №13, №16: проброс `BUYER_REPORTS_LOCAL_TESTING`, обязательность `trusted-proxy` и `WEB_PUSH_VAPID_*` на боевом домене `KAIDA_PUBLIC_DOMAIN`, фильтрация IP/запросов/секретов + HSTS + `256KB` лимит JSON в `Caddyfile.vps`, CLI регистрации Telegram `setWebhook` и пошаговый импорт адресного справочника Алматы через `tools`)
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / схему БД:** **0 изменений UI, CSS, клиентских словарей (`ru`/`kk`), публичных HTTP-маршрутов и схемы БД (0 миграций)**

---

## 1. Единая задача slice

Синхронизировать боевую конфигурацию пилотного сервера с протестированным функционалом (включить исход визита, жалобы, рейтинг продавца и бесплатные браузерные Web Push напоминания об актуальности карточек), закрыть сохранение сырых IP-адресов и поисковых строк в журналах веб-сервера Caddy, запретить запуск боевого домена с выключенной защитой от перебора запросов и снабдить запуск готовыми командами привязки Telegram-бота и загрузки адресного справочника Алматы.

---

## 2. Объём работ (Scope)

### 2.1 Проброс `BUYER_REPORTS_LOCAL_TESTING` и обязательные боевые проверки в `preflight-rules.ts`
- В `ops/deployment/docker-compose.yml` (`x-app-environment`) пробросить `BUYER_REPORTS_LOCAL_TESTING: ${BUYER_REPORTS_LOCAL_TESTING:-0}` (а в `tools` пробросить `KAIDA_PUBLIC_DOMAIN: ${KAIDA_PUBLIC_DOMAIN:-}` для `deploy:preflight` и `telegram:webhook:set`).
- В `ops/deployment/env.template` выставить `BUYER_REPORTS_LOCAL_TESTING=1` для закрытого пилота (включает проверенные «Исход визита» B08, жалобы, кабинет жалоб оператора и рейтинг продавца) и обновить боевые значения по умолчанию `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy` и `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`.
- В `ops/deployment/preflight-rules.ts`:
  - валидировать `BUYER_REPORTS_LOCAL_TESTING` (`'' | '0' | '1'`);
  - валидировать согласованность `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` (либо заданы все три с `mailto:` / `https://` `subject`, либо все три пусты в локальном R3);
  - **Fail-closed правило боевого домена (`KAIDA_PUBLIC_DOMAIN` не пуст):**
    1. `KAIDA_PUBLIC_DOMAIN` обязан быть валидным DNS-именем (без протокола, слэшей, пробелов, `localhost` и сырых IPv4);
    2. `IDENTITY_OTP_SOURCE_PROTECTION` и `PUBLIC_RATE_LIMIT_MODE` обязаны быть равны **`trusted-proxy`** (запуск публичного домена с `off` отклоняется с ошибкой `error`);
    3. `BUYER_REPORTS_LOCAL_TESTING` обязан быть равен **`1`** (чтобы пилот не стартовал с молча отключёнными жалобами и рейтингом);
    4. все три ключа `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` обязаны быть заполнены (**решение PO 2026-12-20 №3: «включаем»**).
  - Локальный R3-стек без `KAIDA_PUBLIC_DOMAIN` (`docker-compose.yml` + `docker-compose.tls-check.yml`) сохраняет совместимость с `off` для изолированной локальной проверки.

### 2.2 Приватность access-логов Caddy, HSTS и дифференцированный лимит тела запроса (`256KB` JSON vs `16MB` медиа)
- В `ops/deployment/Caddyfile.vps` и `ops/deployment/Caddyfile`:
  - настроить встроенный `format filter` в блоке `log` (`wrap json`):
    - удалять поля клиентских IP (`request>remote_ip`, `request>client_ip`), секретные заголовки (`request>headers>Cookie`, `request>headers>Authorization`, `request>headers>X-Telegram-Bot-Api-Secret-Token`, `request>headers>X-Kaida-Client-IP`) и чувствительные query-параметры в `request>uri` (`q`, `lat`, `lng`, `token`, `phone`);
  - в `ops/deployment/Caddyfile.vps` добавить заголовок `Strict-Transport-Security "max-age=31536000"` (`1 год`, без `preload`, безопасно для первого запуска Let's Encrypt DNS-only);
  - ограничить размер тела обычных API/страничных запросов до **`256KB`**, сохранив лимит **`16MB`** только для маршрутов загрузки медиа (`/api/seller/photos`, `/api/seller/photo-input/*`, `/api/seller/voice-input/*`), чтобы злоумышленник не мог слать 16-мегабайтные JSON-тела на обычные маршруты (и при этом R3 smoke с 14 MiB PNG на `/api/seller/photos` продолжал проходить на 100%).

### 2.3 Безопасная CLI-команда регистрации вебхука Telegram и генерации VAPID-ключей (`0 ₸`)
- Добавить CLI `pnpm telegram:webhook:set` (`ops/deployment/telegram-webhook.ts`):
  - читает `KAIDA_PUBLIC_DOMAIN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_WEBHOOK_SECRET`, `TELEGRAM_API_BASE_URL` из окружения контейнера `tools`;
  - валидирует HTTPS-домен и вызывает Telegram Bot API `setWebhook` (`url: https://${KAIDA_PUBLIC_DOMAIN}/api/integrations/telegram/webhook`, `secret_token`, `allowed_updates: ['message']`, `max_connections: 20`, таймаут 10 с, `redirect: 'error'`) + проверяет `getWebhookInfo`;
  - печатает только статус привязки и хост вебхука — **никогда не печатает токен бота или `secret_token`**.
- Добавить удобную одноразовую команду генерации ключей Web Push `pnpm push:generate-vapid` (`ops/deployment/generate-vapid.ts`, вызывает уже установленный `web-push.generateVAPIDKeys()` в контейнере `tools`, чтобы оператору не нужен был Node на хосте VPS).

### 2.4 Пошаговый runbook импорта адресного справочника Алматы (`O-ADDR-IMPORT`), привязки Telegram и запуска напоминаний
- Дополнить `docs/ops/PILOT_PERIMETER_RETENTION.md` (и перекрёстную ссылку в `docs/ops/DEPLOYMENT.md`) полным проверенным разделом запуска на чистом VPS без Node на хосте:
  1. генерация `WEB_PUSH_VAPID_*` через `$COMPOSE --profile tools run --rm tools pnpm push:generate-vapid`;
  2. скачивание официальной выгрузки Казахстана Geofabrik (`.osm.pbf` + `.md5`), проверка контрольной суммы и запуск `$COMPOSE --profile tools run --rm -v /var/tmp/kaida-osm:/osm:ro tools pnpm db:import:addresses -- --pbf /osm/kazakhstan.osm.pbf --source-url ... --checksum ... --source-timestamp ...` (использует `osmium-tool`, добавленный в `tools` в `PH1`);
  3. привязка вебхука Telegram через `$COMPOSE --profile tools run --rm tools pnpm telegram:webhook:set`;
  4. финальная проверка `deploy:preflight` и запуск рабочего стека.

---

## 3. Вне границ slice (Explicit out of scope)

- Изменения API-маршрутов allowlist продавцов, лимита попыток `contact_verification_challenges`, `public-rate-limit` LRU и `identity:purge` — **PH4**.
- Правки `offers.deleted_at IS NULL`, свежести `S-TG-CONTACT`, освобождение квоты 50 фото и семафор Sharp — **PH5**.
- Возврат UI-доступа к `/seller/batch` — **PH5b**.
- Нагрузочный и контрольный прогон полного Docker-стека — **PH6**.
- Любые изменения экранов, CSS, словарей и таблиц БД.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Влияние в PH3 и соблюдение §4 |
|---|---|
| `pilot-perimeter-retention` (`P3`, `v0.0.149`) и `r3-deployment-preparation` (`v0.0.73`) | Усиление боевой конфигурации по решениям PO 2026-12-19 и 2026-12-20 (`EXECUTION_PLAN.md` §4, §4.1а): в `docker-compose.yml` и `env.template` добавляется проброс `BUYER_REPORTS_LOCAL_TESTING`, в `Caddyfile.vps` / `Caddyfile` включается фильтрация IP/запросов/секретов в access-логах, `Strict-Transport-Security` и лимит тела `256KB` для обычных маршрутов (при сохранении `16MB` для загрузки медиа и совместимости локального R3 без `KAIDA_PUBLIC_DOMAIN`). |
| `buyer-offer-reports` (`v0.0.75`), `visit-outcome` (`v0.0.98`), `seller-rating` (`v0.0.113`/`v0.0.127`) | Продуктовая логика жалоб, исхода визита и рейтинга не меняется ни на строку; устраняется расхождение окружения, из-за которого `BUYER_REPORTS_LOCAL_TESTING=1` не передавался в контейнер `app`. |
| `actuality-reminders` (`v0.0.48`) и `seller-removal-notify` | Логика уведомлений не меняется; по решению PO 2026-12-20 (№3 «включаем») заполнение бесплатных ключей `WEB_PUSH_VAPID_*` становится обязательным на боевом домене `KAIDA_PUBLIC_DOMAIN`, а генерация ключей доступна одной командой в `tools`. |
| `pilot-auth-telegram-otp` (`P2`, `v0.0.148`) и `address-directory` (`O-ADDR-IMPORT`) | Логика вебхука и адресных подсказок не меняется; добавляются операторская команда `pnpm telegram:webhook:set` (без вывода секретов) и пошаговая инструкция импорта адресов Алматы через `tools` (`osmium-tool`). |

---

## 5. Ожидаемые модули и границы изменения

- Конфигурация и preflight: `ops/deployment/docker-compose.yml`, `ops/deployment/env.template`, `ops/deployment/preflight-rules.ts`, `ops/deployment/Caddyfile.vps`, `ops/deployment/Caddyfile`.
- Инструменты запуска (`tools`): `ops/deployment/telegram-webhook.ts`, `ops/deployment/generate-vapid.ts`, скрипты `telegram:webhook:set` и `push:generate-vapid` в `package.json`.
- Документация запуска: `docs/ops/PILOT_PERIMETER_RETENTION.md`, `docs/ops/DEPLOYMENT.md`.
- Тесты: `tests/unit/deployment-preflight.test.ts`, `tests/unit/telegram-webhook-setup.test.ts`, `tests/integration/caddy-log-privacy-and-limits.test.ts`.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH3 |
|---|---|---|
| `DB migration` | **нет** | 0 изменений таблиц и миграций |
| `public API` | **нет** | Маршруты и форматы ответов приложения не меняются |
| `auth/security/privacy` | **да** | Запрет старта боевого домена с `off` на защите от перебора и без ключей пуш-напоминаний; фильтрация клиентских IP, поисковых параметров и секретных заголовков из access-логов Caddy; HSTS; отсутствие утечки токена бота в выводе `telegram:webhook:set` |
| `concurrency/atomicity` | **нет** | Конкурентные потоки БД не затрагиваются |
| `data loss` | **нет** | Хранилище БД и фото не модифицируется |
| `external service` | **да** | Вызов Telegram Bot API `setWebhook` / `getWebhookInfo` с жёстким таймаутом `10 с`, `redirect: 'error'` и проверкой секрета заголовка |

---

## 7. Acceptance criteria

1. В `ops/deployment/docker-compose.yml` (`x-app-environment`) проброшен `BUYER_REPORTS_LOCAL_TESTING: ${BUYER_REPORTS_LOCAL_TESTING:-0}` (а в `tools` также проброшен `KAIDA_PUBLIC_DOMAIN: ${KAIDA_PUBLIC_DOMAIN:-}` для `deploy:preflight` и `telegram:webhook:set`), и в `ops/deployment/env.template` выставлены пилотные значения `BUYER_REPORTS_LOCAL_TESTING=1`, `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy`, `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`.
2. `checkEnvironment` и `checkRuntimeEnvironment` при заданном `KAIDA_PUBLIC_DOMAIN` отклоняют конфигурацию (`error`), если домен невалиден, если `IDENTITY_OTP_SOURCE_PROTECTION !== 'trusted-proxy'` или `PUBLIC_RATE_LIMIT_MODE !== 'trusted-proxy'`, если `BUYER_REPORTS_LOCAL_TESTING !== '1'`, либо если отсутствует любой из трёх ключей `WEB_PUSH_VAPID_PUBLIC_KEY` / `WEB_PUSH_VAPID_PRIVATE_KEY` / `WEB_PUSH_SUBJECT`; без `KAIDA_PUBLIC_DOMAIN` локальный R3-режим продолжает проходить.
3. Оба файла `ops/deployment/Caddyfile` и `ops/deployment/Caddyfile.vps` проходят проверку `caddy validate --adapter caddyfile` на образе `caddy:2.10.2-alpine`, удаляют из access-логов сырые IP клиента, чувствительные query-параметры (`q`, `lat`, `lng`, `token`, `phone`) и секретные заголовки (`Cookie`, `Authorization`, `X-Telegram-Bot-Api-Secret-Token`, `X-Kaida-Client-IP`), ограничивают тело обычных запросов до `256KB` с сохранением `16MB` на маршрутах загрузки медиа, а `Caddyfile.vps` выставляет `Strict-Transport-Security`.
4. Команда `pnpm telegram:webhook:set` вызывает `setWebhook` с `url = https://<KAIDA_PUBLIC_DOMAIN>/api/integrations/telegram/webhook`, `secret_token = TELEGRAM_BOT_WEBHOOK_SECRET`, `allowed_updates = ['message']` и проверяет `getWebhookInfo`, никогда не выводя токен бота и `secret_token` ни при успехе, ни при ошибке; команда `pnpm push:generate-vapid` генерирует валидную пару VAPID-ключей внутри `tools`.
5. Runbook `docs/ops/PILOT_PERIMETER_RETENTION.md` содержит полную воспроизводимую последовательность запуска на чистом VPS без Node на хосте: генерация `WEB_PUSH_VAPID_*`, скачивание и проверка Geofabrik `.osm.pbf` + импорт адресов Алматы (`pnpm db:import:addresses` в `tools`), привязка Telegram вебхука (`pnpm telegram:webhook:set`) и `deploy:preflight`.
6. Полный прогон `KAIDA verify`, `CodeQL` и `Dependency review` зелёный; закрытое пользовательское поведение П1 и П2 не изменено.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Unit:** тесты правил `preflight-rules.ts` для `KAIDA_PUBLIC_DOMAIN` (`trusted-proxy`, `BUYER_REPORTS_LOCAL_TESTING=1`, `WEB_PUSH_VAPID_*`, локальный R3 fallback), тесты `telegram-webhook.ts` (`setWebhook` payload, обработка ошибок API, отсутствие утечки секретов в логах/ошибках) и `generate-vapid.ts`.
- **Integration (Linux Docker `caddy:2.10.2-alpine`):** реальный прогон контейнера `caddy:2.10.2-alpine` (`caddy validate` на `Caddyfile` и `Caddyfile.vps` + живой HTTP-запрос с `?q=секретный+адрес&lat=43.25` и секретными заголовками и проверка файла `/var/log/caddy/access.log`, что ни IP клиента, ни `секретный`, ни `43.25`, ни `Cookie` не записались на диск, а JSON > `256KB` на обычный маршрут получает `413` при пропуске > `256KB` на `/api/seller/photos`).
- **Full regression / Branch CI:** `KAIDA verify`, `CodeQL`, `Dependency review`.

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Изменений экранов нет (настройка боевого сервера, приватности журналов и команд первого запуска). После зелёного CI и проверки независимым контролёром PO передаётся краткий отчёт простым языком.

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `2cbbc7b`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | Экранный путь не меняется; обеспечивается работоспособность в боевом пилоте уже принятых шагов [`P1-14`](../../product/CUSTOMER_JOURNEY_MAP.md#p1-14) и [`X-03.1`](../../product/CUSTOMER_JOURNEY_MAP.md#x-03) («Исход визита» и жалобы через проброс `BUYER_REPORTS_LOCAL_TESTING=1`), [`P2-02.1`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-02) (подсказки адресов Алматы после `db:import:addresses`), [`P2-14`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-14) / [`P2-17`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-17) (включение бесплатных пуш-напоминаний продавцам по решению PO 2026-12-20 №3) и [`X-08.1`](../../product/CUSTOMER_JOURNEY_MAP.md#x-08) (привязка Telegram-бота, обязательная защита от перебора и очистка журналов веб-сервера от IP и поисковых фраз). |
| **Мнение автора** | **Согласен с картой пути и решениями PO 2026-12-19 / 2026-12-20.** Без проброса флага жалоб, импорта справочника адресов Алматы и привязки вебхука Telegram эти шаги CJM на новом сервере молча бы не включились. |
| **Решение при расхождении** | Расхождений нет; все пункты входят в утверждённый шаг `PH3` очереди `EXECUTION_PLAN.md` §4.1а (решения PO 2026-12-20). |

---

## 11. Закрытие (`v0.0.157-pilot-config-logs-onboarding`)

- **PR:** [#365](https://github.com/RashRosh/KAIDA.KZ-2.0/pull/365) (`slice/pilot-config-logs-onboarding`, финальный head `ea6843785e6f5be717f34152f920fe5c8f4eca01`) → влит в `main` коммитом `0ef6c687d463feb639aefc3764d30a990bdbbc8d` (`2026-12-25`).
- **Branch CI на `ea6843785e6f5be717f34152f920fe5c8f4eca01`:** `KAIDA verify` (`51720069267` push / `51720076334` PR) `SUCCESS`, `CodeQL` `51720076335` `SUCCESS`, `Dependency review` `51720076322` `SUCCESS`.
- **Merged-`main` CI на `0ef6c687d463feb639aefc3764d30a990bdbbc8d`:** `KAIDA verify` `51722839220` `SUCCESS`, `CodeQL` `51722839249` `SUCCESS`, `OpenSSF Scorecard` `51722839218` `SUCCESS`.
- **Аннотированный тег (`origin`):** `v0.0.157-pilot-config-logs-onboarding` (`3de0e387552c5a390c6fa8dbbcecfee089d3fe63 -> 0ef6c687d463feb639aefc3764d30a990bdbbc8d`).
- **KAIDA Controller:** Pre-merge `APPROVED FOR MERGE`, Post-merge `CHECKPOINT APPROVED`.
