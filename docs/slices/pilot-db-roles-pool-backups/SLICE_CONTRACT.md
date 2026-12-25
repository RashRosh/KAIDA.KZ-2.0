# PH2 (`pilot-db-roles-pool-backups`) — Ограниченная runtime-роль БД, пул и таймауты PostgreSQL, вынос Web Push из транзакции, автоперезапуск БД и автономный бэкап VPS — Slice Contract

- **Статус:** `CLOSED` (`v0.0.156-pilot-db-roles-pool-backups`, PR #364, merge `2cbbc7b`; PO approval 2026-12-20: «да»)
- **База:** `main` @ `c20a58a` (`v0.0.155-pilot-deps-docker-build`), ветка `slice/pilot-db-roles-pool-backups`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH2** из предпилотной очереди `PH1 → PH6` (решение PO 2026-12-20)
- **Покрываемые ID и находки аудита:** `O-ABUSE`, `O-LAUNCH`, `O-PILOT` (находки аудита №2, №4, №10, №17: разделение суперпользователя PostgreSQL и runtime-роли `app`, `restart: unless-stopped` у `postgres`, пул `pg` + `statement_timeout` + вынос сетевых вызовов Web Push из транзакции БД, автономный `rotate-backups.sh` `100755` с правами `0700` без установки Node/`pnpm` на хост VPS)
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / схему таблиц:** **0 изменений UI, CSS, клиентских словарей (`ru`/`kk`), публичных HTTP-контрактов и бизнес-таблиц БД (0 Drizzle-миграций)**

---

## 1. Единая задача slice

Убрать избыточные полномочия суперпользователя БД у рабочего контейнера сайта (`app`), защитить соединения PostgreSQL от зависания при одновременных запросах и отправке Web Push напоминаний, гарантировать автоматический подъём PostgreSQL после перезагрузки сервера и сделать ежедневное резервное копирование на VPS полностью автономным (без установки Node.js/`pnpm` на сам хост сервера и с закрытыми правами `0700` на архивы с персональными данными).

---

## 2. Объём работ (Scope)

### 2.1 Разделение роли мигратора (`tools`) и ограниченной runtime-роли (`app`, `otp-source-cleanup`)
- **`KAIDA_DB_USER` / `KAIDA_DB_PASSWORD`** сохраняются как учётные данные владельца схемы / мигратора и передаются **только** в `postgres` и одноразовый профиль `tools` (`db:migrate`, `db:provision-app-role`, `db:import:production-kb`, `db:import:addresses`, `deploy:preflight`).
- Вводятся обязательные для deployment-стека переменные **`KAIDA_APP_DB_USER`** (например, `kaida_app`; формат `[a-z][a-z0-9_]{2,62}`, не равна `KAIDA_DB_USER` и не равна `postgres` / `kaida` / `kaida_test`) и **`KAIDA_APP_DB_PASSWORD`** (`16+` букв/цифр, не равна `KAIDA_DB_PASSWORD`):
  - в `ops/deployment/docker-compose.yml` контейнеры `app` и `otp-source-cleanup` получают `DATABASE_URL` только с `KAIDA_APP_DB_USER` / `KAIDA_APP_DB_PASSWORD`; пароль суперпользователя `KAIDA_DB_PASSWORD` в окружение `app` и `otp-source-cleanup` не попадает;
  - одноразовые задачи очистки (`*:purge`, `deploy:verify-retention`) также работают под ограниченной runtime-ролью (DML без DDL), тогда как миграции и настройка роли идут под `KAIDA_DB_USER`.
- Добавляется идемпотентный CLI-шаг **`pnpm db:provision-app-role`** (выполняется в `tools` под `KAIDA_DB_USER`, встраивается в `ops/deployment/up.ts` сразу после `pnpm db:migrate` и в runbooks `docs/ops/DEPLOYMENT.md` / `docs/ops/PILOT_PERIMETER_RETENTION.md`):
  - создаёт или обновляет роль `KAIDA_APP_DB_USER` со строгими атрибутами `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`;
  - отзывает `CREATE ON SCHEMA public` у `PUBLIC` и `KAIDA_APP_DB_USER`;
  - выдаёт `CONNECT` на базу, `USAGE` на схему `public`, `SELECT, INSERT, UPDATE, DELETE` на все таблицы в `public`, `USAGE, SELECT` на все sequences в `public`, а также настраивает `ALTER DEFAULT PRIVILEGES FOR ROLE <migrator> IN SCHEMA public` для таблиц и sequences будущих миграций (LISTEN/NOTIFY для `perf-photos` работает в PostgreSQL для любой роли с `CONNECT`).
- **Preflight-контроль (`ops/deployment/preflight-rules.ts` и `ops/deployment/preflight.ts`):**
  - офлайн-правила проверяют наличие, формат и неравенство `KAIDA_APP_DB_USER` ≠ `KAIDA_DB_USER` и `KAIDA_APP_DB_PASSWORD` ≠ `KAIDA_DB_PASSWORD`;
  - онлайн-preflight проверяет реальное подключение под runtime-ролью `KAIDA_APP_DB_USER` и подтверждает в `pg_roles` / `has_schema_privilege`, что у неё `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, `rolcreaterole = false` и отсутствует право `CREATE` в схеме `public`.

### 2.2 Автоматический перезапуск PostgreSQL после перезагрузки VPS
- В `ops/deployment/docker-compose.yml` (и в `ops/deployment/docker-compose.restore-check.yml` не требуется — он одноразовый) для сервиса `postgres` добавить `restart: unless-stopped` вровень с `app`, `otp-source-cleanup` и `caddy`.

### 2.3 Пул соединений `pg`, `statement_timeout` и вынос Web Push из транзакции БД
- **Пул и таймаут запросов (`src/db/client.ts`):**
  - увеличить размер пула `createDatabase` по умолчанию с `5` до **`15`** соединений (настраивается через необязательную переменную `DATABASE_POOL_MAX`, целое `2..50`, при некорректном значении — безопасный fallback на `15`), что укладывается с большим запасом в стандартный лимит PostgreSQL 18 (`max_connections = 100`) на 4 ГБ VPS;
  - задать на пуле `createDatabase` защитный таймаут выполнения SQL-запроса **`statement_timeout: 15_000` мс** (настраивается через `DATABASE_STATEMENT_TIMEOUT_MS`, с возможностью передать явную опцию в `createDatabase(url, options)`).
- **Сетевой таймаут и разгрузка транзакции напоминаний (`src/modules/reminders/**`):**
  - в `src/modules/reminders/infrastructure/web-push-sender.ts` добавить явный HTTP-таймаут `timeout: 10_000` мс в вызов `webpush.sendNotification(...)`;
  - в `src/modules/reminders/application/run-actuality-reminders.ts` и `reminders.repository.ts` убрать удержание открытой SQL-транзакции (`database.transaction(...)`) на время внешних сетевых запросов `await dependencies.send(target, payload)`:
    - взаимное исключение параллельных запусков обеспечивается сессионным advisory lock (`pg_try_advisory_lock(hashtext('actuality-reminders'))`) на выделенном соединении **вне открытой транзакции** (не удерживает MVCC `xmin`, не блокирует `VACUUM` и гарантированно снимается в `finally` через `pg_advisory_unlock` / закрытие клиента при обрыве);
    - выборка `findDueOffers` / `listSubscriptions`, удаление `404/410` подписок `deleteSubscription` и фиксация `recordSent` выполняются короткими атомарными запросами; все продуктовые гарантии `actuality-reminders` (группировка на продавца, тихие часы, повтор при сбое доставки, удаление `gone` подписок, защита от дублей при `Promise.all`) сохраняются один в один.

### 2.4 Автономный бэкап `rotate-backups.sh` без Node/`pnpm` на хосте VPS (`100755`, права `0700`)
- Зафиксировать в Git исполняемый режим **`100755`** для `ops/deployment/scripts/rotate-backups.sh`.
- Закрыть права доступа к резервным копиям (содержащим телефоны и хэши активных сессий):
  - `rotate-backups.sh` работает с `umask 077`, создаёт и приводит `KAIDA_BACKUP_ROOT` и новый каталог `kaida-backup-<timestamp>` к правам **`0700`**;
  - в `docs/ops/PILOT_PERIMETER_RETENTION.md` команда подготовки `/var/backups/kaida` обновляется на `install -d -m 0700 /var/backups/kaida`.
- Убрать зависимость `rotate-backups.sh` от установленных на хосте VPS Node.js 24, `pnpm` и `node_modules` **без монтирования `/var/run/docker.sock` в контейнеры**:
  - если на хосте доступен `pnpm` и `node_modules` (локальная машина разработчика) и не задан принудительный контейнерный режим, поддерживается прежний вызов;
  - на чистом Docker-хосте VPS (по умолчанию в боевом расписании через `KAIDA_TOOLS_IMAGE`, default `kaida-tools:local`) `rotate-backups.sh` сам снимает единый атомарный снимок БД через `docker exec` в `${DB_CONTAINER}` (`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` + `pg_export_snapshot()` + метаданные таблиц/миграций/фото + `pg_dump -Fc --no-owner --no-privileges --snapshot=...`), а затем запускает одноразовый контейнер `kaida-tools` (с read-only монтированием каталога фото и монтированием каталога создаваемого бандла) для выполнения штатного R2-упаковщика (`ops/backup-restore/backup.ts`): копирование фото, проверка наличия всех файлов из снимка БД, расчёт `SHA256SUMS` и атомарная запись `manifest.json` последним шагом.
  - Формат итогового бандла остаётся **100% идентичным контракту R2** и проходит штатные `pnpm backup:restore` и `pnpm backup:verify`.

---

## 3. Вне границ slice (Explicit out of scope)

- Проброс `BUYER_REPORTS_LOCAL_TESTING=1`, фильтрация логов Caddy, HSTS, обязательный `trusted-proxy` в preflight при `KAIDA_PUBLIC_DOMAIN`, `setWebhook`, генерация Web Push VAPID-ключей и runbook импорта адресов Алматы — **PH3**.
- Проверка allowlist продавцов на фото/адресах/пушах, лимиты `contact_verification_challenges`, `public-rate-limit`, `sameOrigin`, схема вебхука Telegram и `identity:purge` — **PH4**.
- Правки `offers.deleted_at IS NULL`, свежести `S-TG-CONTACT`, освобождение квоты 50 фото и семафор памяти Sharp — **PH5**.
- Возврат UI-доступа к `/seller/batch` — **PH5b**.
- Облачное/внешнее шифрование или отправка бэкапов в платный S3 (`PROJECT_RULES.md` §10.1 — 0 ₸).
- Любые изменения пользовательского интерфейса, CSS, локализации и публичных HTTP-маршрутов.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Влияние в PH2 и соблюдение §4 |
|---|---|
| `r3-deployment-preparation` (`v0.0.73`) и `pilot-perimeter-retention` (`v0.0.149`) | **Усиление безопасности по принципу наименьших привилегий (решение PO 2026-12-20, §4.1а):** шаблон `ops/deployment/env.template`, `docker-compose.yml`, `up.ts` и `preflight` дополняются отдельной ограниченной runtime-ролью `KAIDA_APP_DB_USER` / `KAIDA_APP_DB_PASSWORD` и `restart: unless-stopped` для `postgres`; `rotate-backups.sh` получает бит `100755`, права `0700` и автономный контейнерный режим без Node/`pnpm` на хосте. Изоляция от dev-стека (`kaida` / `kaida_test` / порт `5432`) и правило ротации бэкапов (14 дней, защита последней валидной копии) полностью сохраняются. |
| `backup-restore` (`R2`, `v0.0.64`) | Формат бандла (`db.dump`, `photos/`, `SHA256SUMS`, `manifest.json` последним), механизм MVCC-согласованности (`pg_export_snapshot()` до копирования фото) и команды `backup:create`, `backup:restore`, `backup:verify` сохраняются без изменений формата; добавляется внутренний CLI-вход для сборки бандла из уже снятого на хосте `pg_export_snapshot` + `db.dump` внутри контейнера `kaida-tools`. |
| `actuality-reminders` (`v0.0.48`) | Все продуктовые правила (моменты 24 ч / 144 ч, тихие часы 21:00–09:00 Алматы, 1 уведомление на продавца и момент, удаление `404/410` подписок, повтор при ошибке, защита от дублей при конкурентном запуске) сохраняются 100%; меняется только внутренняя реализация блокировки и таймаута, чтобы сетевой вызов Web Push не держал открытую SQL-транзакцию. |

---

## 5. Ожидаемые модули и границы изменения

- Пул БД и напоминания: `src/db/client.ts`, `src/cli/provision-app-db-role.ts` (+ скрипт в `package.json`), `src/modules/reminders/infrastructure/web-push-sender.ts`, `src/modules/reminders/infrastructure/reminders.repository.ts`, `src/modules/reminders/application/run-actuality-reminders.ts`.
- Деплой, preflight и бэкапы: `ops/deployment/docker-compose.yml`, `ops/deployment/env.template`, `ops/deployment/preflight-rules.ts`, `ops/deployment/preflight.ts`, `ops/deployment/up.ts`, `ops/deployment/scripts/rotate-backups.sh`, `ops/backup-restore/**`, `ops/deployment/schedules/**` (при необходимости проброса `KAIDA_TOOLS_IMAGE`), `docs/ops/DEPLOYMENT.md`, `docs/ops/PILOT_PERIMETER_RETENTION.md`.
- Тесты: `tests/unit/**` и `tests/integration/**` (проверка прав ограниченной роли PostgreSQL, пула и `statement_timeout`, конкурентности и освобождения транзакции в `runActualityReminders`, автономного прогона `rotate-backups.sh` с `PATH` без `pnpm`/`node` и прав `0700`).

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH2 |
|---|---|---|
| `DB migration` | **нет** | Бизнес-схема и `drizzle/migrations` не меняются; настройка привилегий роли проверяется интеграционным тестом на реальном PostgreSQL 18 (включая DML, sequences, `LISTEN/NOTIFY` и запрет `CREATE TABLE` / `DROP TABLE`) |
| `public API` | **нет** | Публичные HTTP-маршруты и ответы не меняются |
| `auth/security/privacy` | **да** | Лишение runtime-процесса `app` прав `SUPERUSER`/`BYPASSRLS`/DDL и доступа к паролю мигратора; закрытие каталога бэкапов с ПД и сессиями правами `0700`; отказ от проброса `docker.sock` в контейнеры |
| `concurrency/atomicity` | **да** | Сохранение взаимного исключения параллельных запусков `runActualityReminders` через сессионный advisory lock с гарантированным освобождением в `finally` и сохранение MVCC-согласованности снимка `pg_export_snapshot()` в `rotate-backups.sh` |
| `data loss` | **да** | Проверка полного цикла `rotate-backups.sh` (без `pnpm` в `PATH`) → валидация `manifest.json` / `SHA256SUMS` → `backup:restore` в чистую БД и сверка `backup:verify`; сохранение защиты последней валидной копии |
| `external service` | **да** | Жёсткий 10-секундный таймаут на вызовы внешних серверов Web Push вне транзакции БД |

---

## 7. Acceptance criteria

1. В `ops/deployment/docker-compose.yml` сервис `postgres` имеет `restart: unless-stopped`, а сервисы `app` и `otp-source-cleanup` подключаются к PostgreSQL через отдельную роль `KAIDA_APP_DB_USER` / `KAIDA_APP_DB_PASSWORD` (без передачи `KAIDA_DB_PASSWORD` в их окружение).
2. `pnpm db:provision-app-role` идемпотентно создаёт/обновляет роль `KAIDA_APP_DB_USER` на PostgreSQL 18: у роли `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, `rolcreaterole = false`; под этой ролью проходят чтение/запись таблиц приложения, sequences и `LISTEN/NOTIFY`, а попытка выполнить `CREATE TABLE` или `DROP TABLE` в `public` отклоняется PostgreSQL (`permission denied`).
3. `checkEnvironment` / `checkRuntimeEnvironment` и онлайн-`deploy:preflight` отклоняют конфигурацию, где `KAIDA_APP_DB_USER` отсутствует, совпадает с `KAIDA_DB_USER` (или `postgres`), использует тот же пароль, либо имеет в БД права суперпользователя / `BYPASSRLS` / `CREATE` на схему `public`.
4. `createDatabase` (`src/db/client.ts`) создаёт пул с `max = 15` по умолчанию (настраивается `DATABASE_POOL_MAX`) и `statement_timeout = 15000` мс по умолчанию (настраивается `DATABASE_STATEMENT_TIMEOUT_MS`); зависший запрос `pg_sleep` сверх лимита обрывается по `statement_timeout`, не блокируя пул навсегда.
5. `createWebPushSender` передаёт сетевой `timeout: 10_000` мс в `webpush.sendNotification`, а `runActualityReminders` выполняет сетевую отправку `send(...)` **вне открытой SQL-транзакции** (`pg_stat_activity` подтверждает отсутствие `idle in transaction` во время ожидания `send`), сохраняя защиту от дублей при параллельном `Promise.all` запуске, удаление `gone` подписок и повтор при неуспешной доставке.
6. Файл `ops/deployment/scripts/rotate-backups.sh` имеет режим `100755` в Git, выставляет права `0700` на `KAIDA_BACKUP_ROOT` и созданный каталог бэкапа, и успешно создаёт валидный R2-бандл (`db.dump`, `photos/`, `SHA256SUMS`, `manifest.json`) в окружении, где в `PATH` **отсутствуют `pnpm` и `node`** (только системные утилиты и `docker`), без монтирования `/var/run/docker.sock`; созданный бандл успешно проходит `backup:restore` и `backup:verify`.
7. Полный регрессионный прогон и branch CI (`KAIDA verify`, `CodeQL`, `Dependency review`) полностью зелёные; пользовательское поведение П1 и П2 не изменено.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Unit:** тесты правил preflight (`KAIDA_APP_DB_*`, `restart: unless-stopped`), конфигурации пула `createDatabase` (`max`, `statement_timeout`), таймаута `createWebPushSender`.
- **Integration (PostgreSQL 18 + Linux Docker):**
  - тест `provision-app-db-role`: повторный запуск (идемпотентность), проверка флагов `pg_roles`, проверка рабочего DML + `LISTEN/NOTIFY` и отказа на `CREATE TABLE` / `DROP TABLE` + проверка онлайн-preflight на отказ при суперпользователе;
  - тест `statement_timeout` на живом пуле PostgreSQL 18 и тест `runActualityReminders`: во время зависшего/медленного `send` в `pg_stat_activity` нет `idle in transaction`, параллельные запуски отправляют ровно 1 раз;
  - живой тест `rotate-backups.sh` на изолированном контейнере PostgreSQL 18 с урезанным `PATH` (без `node` и `pnpm`), проверкой прав `0700` (`stat -c %a`), проверкой защиты последней копии при ротации и реальным восстановлением бандла через `backup:restore` + `backup:verify`.
- **Full regression / Branch CI:** `KAIDA verify`, `CodeQL`, `Dependency review`.

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Изменений экранов и пользовательских сценариев нет (технический этап защиты сервера и резервного копирования). После зелёного CI и проверки независимым контролёром PO передаётся короткий отчёт простым языком на 4 пункта (автоперезапуск базы, ограниченный доступ сайта к базе, устойчивость к зависаниям и проверенный ночной бэкап + восстановление из него).

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `c20a58a`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | Экраны и действия покупателя и продавца не меняются. Технически защищаются шаги [`X-08`](../../product/CUSTOMER_JOURNEY_MAP.md#x-08) («Вход и допуск реальных пользователей» — защита базы с телефонами и сессиями через ограниченную роль БД, права `0700` на бэкапы и автоподъём БД после перезагрузки) и [`P2-14`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-14) / [`P2-17`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-17) («Подтверждать наличие и цену» / «Оповещения продавца» — отправка Web Push напоминаний с таймаутом вне транзакции БД не подвешивает пул соединений витрины). |
| **Мнение автора** | **Неприменимо (внутренний инфраструктурный срез надёжности и безопасности без изменения пользовательского пути).** Все закрытые пользовательские сценарии сохраняются без изменений. |
| **Решение при расхождении** | Расхождений с CJM и закрытыми продуктовыми контрактами нет; этап утверждён в очереди `EXECUTION_PLAN.md` §4.1а (решение PO 2026-12-20). |

---

## 11. Закрытие (`v0.0.156-pilot-db-roles-pool-backups`)

- **PR:** [#364](https://github.com/RashRosh/KAIDA.KZ-2.0/pull/364) (`slice/pilot-db-roles-pool-backups`, финальный head `2487b47ee7fbf70cec8a0531fcfd9be185b3416a`) → влит в `main` коммитом `2cbbc7bec82cbf49cd1bdc43edcdc982d3ef9b0a` (`2026-12-20`).
- **Branch CI на `2487b47ee7fbf70cec8a0531fcfd9be185b3416a`:** `KAIDA verify` (`50677555258` push / `50677602917` PR — `100` unit файлов `1 154` теста, `120` integration файлов `635` тестов, `593` Playwright E2E) `SUCCESS`, `CodeQL` `50677602914` `SUCCESS`, `Dependency review` `50677602880` `SUCCESS`.
- **Merged-`main` CI на `2cbbc7bec82cbf49cd1bdc43edcdc982d3ef9b0a`:** `KAIDA verify` `50680531783` `SUCCESS`, `CodeQL` `50680531833` `SUCCESS`, `OpenSSF Scorecard` `50680531795` `SUCCESS`.
- **Аннотированный тег (`origin`):** `v0.0.156-pilot-db-roles-pool-backups` (`a848314d07c14910084af1afc19b80481ecc4d05 -> 2cbbc7bec82cbf49cd1bdc43edcdc982d3ef9b0a`).
- **KAIDA Controller:** Pre-merge `APPROVED FOR MERGE`, Post-merge `CHECKPOINT APPROVED`.
