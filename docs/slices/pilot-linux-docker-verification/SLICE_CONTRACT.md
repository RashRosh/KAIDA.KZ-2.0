# PH6 (`pilot-linux-docker-verification`) — Контрольная чистая сборка и полная репетиция боевого Linux Docker-стека в лимите 4 ГБ RAM до покупки VPS — Slice Contract

- **Статус:** `APPROVED — Product Owner («Да»)`
- **База:** `main` @ `405bd67` (`v0.0.160-pilot-seller-batch-access`), ветка `slice/pilot-linux-docker-verification`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, финальный шаг **PH6** (7 из 7) предпилотной очереди `PH1 → PH6` (решения PO 2026-12-20; после закрытия снимается технический стоп на аренду пилотного VPS PS.kz Basic-3)
- **Покрываемые ID и находки аудита:** `O-LAUNCH`, `O-PILOT`, `O-LIMITS`, `Q-R3` (полное развёртывание Docker не было проверено на аудите 20.12 из-за Windows Docker Desktop; требуется контрольная проверка всех исправлений PH1–PH5b в нативном Linux Docker до траты денег на VPS)
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1; выполняется на имеющейся Linux x86_64 Docker-среде с искусственным ограничением памяти контейнеров под профиль PS.kz Basic-3 `4 vCPU / 4 ГБ RAM`)
- **Влияние на UI / i18n / схему БД:** **0 изменений UI, `kaida.css`, i18n и схемы БД** (верификационный срез; точечные багфиксы в `Dockerfile` / `ops/deployment/` допускаются только если живой прогон выявит реальный дефект, с фиксацией в отчёте и тестах)

---

## 1. Единая задача slice

Провести генеральную репетицию реального пилотного запуска KAIDA.KZ в нативном Linux Docker с профилем памяти целевого сервера **PS.kz Basic-3 (4 vCPU / 4 ГБ RAM)** до оплаты аренды VPS и подтвердить фактическим прогоном:
1. чистые образы `kaida-tools` и `kaida-app` собираются с нуля без кэша и содержат все нужные инструменты и лицензии (`osmium-tool`, OpenCorpora, не-root `UID 1000`);
2. полный боевой стек (`postgres` + `tools` + `app` под ограниченной ролью БД + `otp-source-cleanup` + `caddy` с `Caddyfile.vps`) стартует с чистого листа, проходит `deploy:preflight` и `deploy:verify-retention`, корректно фильтрует журналы и ограничивает размер JSON-запросов;
3. резервное копирование, автономная ротация `rotate-backups.sh` (без Node/`pnpm` на хосте) и чистое восстановление в отдельную пустую БД + том фото проходят от начала до конца с побайтовым совпадением фотографий (R2);
4. одновременная загрузка `5` тяжёлых фотографий по `50 МП` в реальный контейнер `kaida-app` внутри жёсткого лимита памяти `4 ГБ` не приводит к падению по нехватке памяти (OOM), выдаёт корректные WebP без EXIF/GPS и освобождает квоту 50 фото без удаления файлов на диске;
5. после завершения репетиции все временные контейнеры, сети, тома и файлы удаляются, а точные измеренные цифры и результаты фиксируются в [`VERIFICATION_REPORT.md`](VERIFICATION_REPORT.md).

---

## 2. Объём работ (Scope)

### 2.1 Чистая сборка Linux Docker без кэша (`kaida-tools` и `kaida-app`)
- Собрать оба таргета `Dockerfile` (`tools` и `runtime`) с флагом `--no-cache` в нативном `linux/amd64` Docker Engine.
- Проверить внутри собранных образов:
  - запуск от не-root пользователя `UID/GID 1000`;
  - наличие и работоспособность `osmium --version` в `kaida-tools` (для импорта адресов Алматы `O-ADDR-IMPORT`);
  - наличие `src/modules/search/word-forms/LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` в `kaida-app` (`O-OC-LIC`);
  - зафиксировать время сборки и итоговый размер обоих образов.

### 2.2 Полный боевой VPS-стек под профилем 4 ГБ RAM (`postgres` + `app` + `otp-source-cleanup` + `caddy`)
- Запустить изолированный проверочный стек поверх `ops/deployment/docker-compose.yml` + `ops/deployment/docker-compose.vps.yml` с временным локальным memory/port override (вне репозитория), ограничивающим суммарную память стека в пределах целевого VPS `4 ГБ RAM` (например: `postgres: 1024m`, `app: 1536m`, `otp-source-cleanup: 256m`, `caddy: 256m` — итого `3.0 ГБ` жёсткий потолок с запасом `1 ГБ` на ОС Linux).
- Выполнить пошаговую боевую инициализацию с чистого тома (как на новом VPS):
  1. `db:migrate` (через `tools` от роли мигратора `KAIDA_DB_USER`);
  2. `db:provision-app-role` (создание ограниченной роли `KAIDA_APP_DB_USER` + проверка в `pg_roles`, что `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, и негативная проверка, что `kaida_app` получает `permission denied` при попытке `CREATE TABLE` / `DROP TABLE`);
  3. `db:import:production-kb` (Production KB v2: проверка итоговых счётчиков и идемпотентности повторного запуска);
  4. генерация свежих `WEB_PUSH_VAPID_*` через `tools pnpm push:generate-vapid`;
  5. `deploy:preflight` — зелёный проход с полным боевым конфигом (`BUYER_REPORTS_LOCAL_TESTING=1`, `trusted-proxy`, `isolated-proxy`, `PURGE_SCHEDULER_VERIFIED=yes`, `WEB_PUSH_VAPID_*`, `OTP_DELIVERY_MODE=telegram`, раздельные `KAIDA_DB_USER` / `KAIDA_APP_DB_USER`) + проверка fail-closed отказа при сломанном конфиге;
  6. `deploy:verify-retention` — зелёный проход проверки политик хранения и очистки;
  7. проверка `GET /api/health` (`200`, `no-store`), рестарта контейнера `postgres` (`restart: unless-stopped`), работы `otp-source-cleanup` healthcheck, а также `Caddyfile.vps`:
     - прохождение запроса через Caddy с `X-Kaida-Client-IP` и очистка поддельных `X-Forwarded-For` / `X-Kaida-Client-IP`;
     - отклонение JSON-тела `> 256KB` (`413`);
     - отсутствие в логах доступа Caddy сырых IP, query-строки `?q=...`, `Cookie` и `Authorization`;
     - наличие заголовка `Strict-Transport-Security` и раздача `/media/photos/<id>/display` напрямую из read-only тома `/srv/public-photos`.

### 2.3 Полный цикл «бэкап → автономная ротация → чистое восстановление → проверка»
- Создать тестовые данные (продавец, точка, карточка с фотографией) в работающем стеке.
- Снять полный онлайн-бэкап (`backup:create`) через `tools` во временный защищённый каталог (`0700`).
- Прогнать автономный скрипт `ops/deployment/scripts/rotate-backups.sh` на хосте с чистым `PATH` без Node/`pnpm` (подтвердить удаление просроченных фиктивных копий, сохранение свежего валидного бэкапа и защиту последнего бэкапа от удаления).
- Восстановить снятый бэкап в совершенно чистую изолированную PostgreSQL + пустой том фото (`backup:restore` + `backup:verify`), подтвердив совпадение таблиц, строк, файлов фото и их SHA-256 хешей.

### 2.4 Стресс-тест 5×50 МП фото в контейнере `kaida-app` (лимит `1536m` внутри `4 ГБ` стека) + освобождение квоты
- Сгенерировать 5 реальных 50-мегапиксельных изображений (`8000×6250` с EXIF-ориентацией и GPS-меткой) и отправить их **одновременно** (`Promise.all`) в `POST /api/seller/photos` работающего контейнера `kaida-app` (авторизованный allowlist-продавец).
- Проверить и зафиксировать:
  - `OOMKilled = false`, `RestartCount = 0`, пиковое потребление RAM контейнера `kaida-app` (`docker stats` / `memory.peak`) существенно ниже лимита;
  - все 5 фото обработаны успешно (без падений `500`), у итоговых WebP размеры `display ≤ 1600 px` / `thumb ≤ 480 px`, EXIF/GPS удалены;
  - вызов `DELETE /api/seller/photos/[id]` возвращает `200 { released: true }` и освобождает квоту при сохранении файлов в томе `photos` (инвариант R2).

### 2.5 Документация и уборка среды
- Записать все фактические команды, тайминги, размеры образов, пиковый RSS, результаты негативных и позитивных проверок и выявленные ограничения в `docs/slices/pilot-linux-docker-verification/VERIFICATION_REPORT.md`.
- Если живой прогон обнаружит реальную ошибку в `Dockerfile`, `ops/deployment/**` или runtime-коде — исправить её минимальным целевым патчем с регрессионным тестом и прогнать проверку заново.
- После завершения полностью остановить и удалить временные проверочные Docker-контейнеры, сети, тома и каталоги бэкапов (не трогая основную dev-БД репозитория).

---

## 3. Вне границ slice (Explicit out of scope)

- Фактическая покупка/аренда VPS, настройка реального DNS-домена, выдача боевого Let's Encrypt сертификата и регистрация боевого Telegram-бота (`O-PAID-INFRA` — отдельный операционный этап после закрытия PH6 и решения PO).
- Изменение продуктовых экранов, i18n или схемы БД (если не потребуется аварийный фикс дефекта, найденного при проверке).
- Нагрузочное тестирование сотен одновременных пользователей или масштабирование сверх целевого закрытого пилота 10–30 продавцов.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Проверка в PH6 |
|---|---|
| `r3-deployment-preparation` (`v0.0.73`), `backup-restore` (`R2`, `v0.0.64`) | Воспроизводимая чистая сборка Linux, `deploy:preflight`, `backup → rotate → clean restore → verify` с сохранением R2 |
| `pilot-perimeter-retention` (`P3`, `v0.0.149`), `PH1–PH5b` (`v0.0.155`–`v0.0.160`) | Живое сквозное подтверждение всех предпилотных исправлений в едином Linux Docker-стеке: зависимости и `osmium-tool`, роль `kaida_app`, `rotate-backups.sh`, `Caddyfile.vps`, `WEB_PUSH_VAPID_*`, `BUYER_REPORTS_LOCAL_TESTING=1`, защита API и 5×50 МП Sharp под лимитом 4 ГБ RAM |

---

## 5. Ожидаемые артефакты и границы изменения

- `docs/slices/pilot-linux-docker-verification/SLICE_CONTRACT.md`
- `docs/slices/pilot-linux-docker-verification/VERIFICATION_REPORT.md`
- `docs/product/EXECUTION_PLAN.md`, `docs/agents/CURRENT_STATE.md`, `docs/slices/pilot-seller-batch-access/SLICE_CONTRACT.md` (§11 закрытие PH5b)
- Опционально (только при обнаружении реального дефекта на живом прогоне): минимальный фикс в `Dockerfile` / `ops/deployment/**` + автотест.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH6 |
|---|---|---|
| `DB migration` | нет | Проверяется накат всех существующих `0000..0045` на чистую БД |
| `public API` | нет (проверка) | Проверяем реальные `GET /api/health`, `POST/DELETE /api/seller/photos`, `413` через Caddy |
| `auth/security/privacy` | **да** (проверка) | Живая проверка не-root контейнеров, роли `kaida_app` без суперправ, очистки логов Caddy от IP/`?q=`/`Cookie` и fail-closed `deploy:preflight` |
| `concurrency/atomicity` | **да** (проверка) | Живая параллельная отправка 5×50 МП фото в контейнер `app` под жёстким memory cap |
| `data loss` | **да** (проверка) | Изолированный проект Compose (отдельный от dev-БД) + проверка `backup → rotate → clean restore` |
| `external service` | нет | Локальный Telegram-стаб / self-signed TLS без обращений во внешние сервисы |

---

## 7. Acceptance criteria

1. `kaida-tools` и `kaida-app` собраны с `--no-cache` на нативном `linux/amd64` Docker без ошибок; в образах подтверждены не-root `UID 1000`, `osmium-tool` и лицензия OpenCorpora.
2. Боевой стек (`postgres`, `app`, `otp-source-cleanup`, `caddy`) поднят с чистого листа в пределах лимита `4 ГБ RAM`, пройдены `db:migrate`, `db:provision-app-role` (роль `kaida_app` без суперправ и DDL), `kb:import`, `push:generate-vapid`, `deploy:preflight` (позитив + негатив), `deploy:verify-retention` и проверка `Caddyfile.vps` (логи без IP/`?q=`/`Cookie`, HSTS, лимит `256KB`, статика `/srv/public-photos`).
3. Полный цикл `backup:create → rotate-backups.sh (без Node/pnpm) → backup:restore в чистую БД и том → backup:verify` завершён со 100% совпадением данных и SHA-256 фото.
4. Стресс-тест 5 одновременных 50 МП фото в реальном контейнере `kaida-app` (`mem_limit <= 1536m`) завершён без OOM (`OOMKilled=false`, `RestartCount=0`), с корректными WebP без EXIF/GPS и R2-безопасным освобождением квоты.
5. Все измеренные показатели зафиксированы в `VERIFICATION_REPORT.md`, временные ресурсы Docker удалены, Branch CI и `KAIDA Controller` зелены.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- Живой прогон всех шагов §2.1–§2.4 в нативном Linux Docker с записью фактических логов/метрик в `VERIFICATION_REPORT.md`.
- Полный Branch CI (`KAIDA verify`, `CodeQL`, `Dependency review`) и проверка `KAIDA Controller` (Pre-PR → Pre-Merge → Post-Merge Checkpoint).

---

## 9. Сценарий приёмки PO (`PROJECT_RULES.md` §7)

Внешний вид экранов не меняется. По итогам генеральной репетиции PO получает короткий итоговый отчёт простым языком: прошёл ли стек все проверки в лимите 4 ГБ памяти и готов ли проект к аренде сервера PS.kz Basic-3.

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `405bd67`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | [`X-08`](../../product/CUSTOMER_JOURNEY_MAP.md#x-08) («Вход и допуск реальных пользователей») и [`X-05`](../../product/CUSTOMER_JOURNEY_MAP.md#x-05) («Запуск локальной зоны и первый цикл ценности»): контрольная проверка эксплуатационной готовности всех сквозных путей до допуска первых реальных продавцов и покупателей. |
| **Мнение автора** | **Согласен с картой пути и решениями PO 2026-12-20.** Нативная Linux Docker-репетиция закрывает последний непроверенный пункт аудита 20.12 (где Windows Docker Desktop не запустился) и даёт фактическое подтверждение надёжности стека в лимите 4 ГБ RAM до оплаты VPS. |
| **Решение при расхождении** | Расхождений нет; это заключительный шаг `PH6` утверждённой очереди `EXECUTION_PLAN.md` §4.1а. |
