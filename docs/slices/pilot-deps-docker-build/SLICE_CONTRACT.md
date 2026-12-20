# PH1 (`pilot-deps-docker-build`) — Обновление зависимостей безопасности, воспроизводимая сборка `Dockerfile` и кроссплатформенный тест — Slice Contract

- **Статус:** `CLOSED — 2026-12-20 (PR #363, merge c20a58a, v0.0.155-pilot-deps-docker-build)`
- **База:** `main` @ `db73761` (после чекпоинта `v0.0.154-seller-archive` и `O-OC-LIC` PR #362), ветка `slice/pilot-deps-docker-build`
- **Место в плане:** `EXECUTION_PLAN.md` §4.1а, шаг **PH1** из предпилотной очереди `PH1 → PH6` (решение PO 2026-12-20: `1 да`)
- **Покрываемые ID:** `Q-R3` / `O-SEC-AUTO` (актуализация зависимостей и рецепта `Dockerfile` перед развёртыванием), подготовка инструментария для `O-ADDR-IMPORT` (`osmium-tool` в `kaida-tools`), комплектность лицензии `O-OC-LIC` в `runtime`-образе
- **Бюджет:** **0 ₸** (`PROJECT_RULES.md` §10.1)
- **Влияние на UI / i18n / БД:** **0 изменений UI, CSS, клиентских словарей (`ru`/`kk`), публичных API и схемы БД (0 миграций)**

---

## 1. Единая задача slice

Восстановить чистую воспроизводимую сборку контейнеров `kaida-app` (`runtime`) и `kaida-tools` (`tools`) на актуальном Debian Trixie, устранить известные уязвимости рабочих и сборочных зависимостей (`next`, `eslint-config-next`, `zod` и доступные патчи из `pnpm audit`), оснастить образ `tools` утилитой `osmium-tool` для штатного запуска импорта адресного справочника Алматы в контейнере, включить лицензионное уведомление OpenCorpora в `runtime`-образ и убрать платформенный сбой модульного теста `public-photos-config.test.ts` на Windows.

---

## 2. Объём работ (Scope)

### 2.1 Обновление зависимостей безопасности (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`)
- **Прямые зависимости:**
  - обновить `next` и `eslint-config-next` с `16.3.8` до актуального патч-релиза ветки `16.4.x` (`>= 16.4.6`), закрывающего все 9 опубликованных advisory для `next` (`2 critical`, `1 high`, `6 moderate`), и убедиться, что транзитивная зависимость `medeo-font -> next` в `pnpm-lock.yaml` разрешается в ту же единую пропатченную версию без дубликата `16.3.8`;
  - обновить `zod` с `4.6.1` до `>= 4.6.7` (закрывает `GHSA-mrhx-c7xc-m3w5`, `high`);
  - обновить `vitest` с `4.1.11` до `>= 4.1.12` (закрывает advisory `@vitest/mocker`).
- **Транзитивные патчи (`overrides` в `pnpm-workspace.yaml`):**
  - обновить существующие и добавить минимальные мажорно-совместимые `overrides` для закрытия известных уязвимостей в дереве зависимостей (`brace-expansion@1 >= 1.1.21`, `brace-expansion@5 >= 5.0.12`, `semver@6 >= 6.3.2`, `semver@7 >= 7.8.6`, `cross-spawn@7 >= 7.1.1`, `vite@8 >= 8.3.7`; для `minimatch` применить патч при сохранении работоспособности CommonJS-плагинов `pnpm lint`, иначе зафиксировать техническую причину в `ops/deployment/dependency-patches.md`).
- **Целевой порог `pnpm audit`:**
  - `pnpm audit --prod`: **0 уязвимостей всех уровней** (`0 critical, 0 high, 0 moderate, 0 low`);
  - полный `pnpm audit` (включая dev-зависимости): **`0 critical` и `0 high`**.
- Зафиксировать обновлённую дельту версий и закрытые advisory в `ops/deployment/dependency-patches.md`.

### 2.2 Починка сборки `Dockerfile` и комплектности образов (`runtime` и `tools`)
- **Базовый слой `os-base` (`Dockerfile`):**
  - сохранить пиннинг базового образа `node:24.19.0-trixie-slim` по SHA-256 digest (`.node-version` = `24.19.0`);
  - убрать жёсткие `=version` привязки к удалённым из репозиториев Debian ревизиям (`libssl3t64=3.5.7-1~deb13u3`, `openssl-provider-legacy=3.5.7-1~deb13u3` и соседним пакетам), заменив их на обновление установленных пакетов базового образа из актуальных репозиториев `trixie` / `trixie-security` (`apt-get update && apt-get upgrade -y` с очисткой `/var/lib/apt/lists/*` в том же слое), чтобы выпуск новых секьюрити-обновлений Debian больше не ломал `docker build`.
- **Образ `tools` (`Dockerfile`):**
  - установить `osmium-tool` (`--no-install-recommends`, с удалением `/var/lib/apt/lists/*` в том же слое и переключением обратно на `USER 1000:1000`) **только** в target `tools`, чтобы команда `pnpm db:import:addresses` имела доступ к `osmium` внутри изолированной сети Docker Compose;
  - оформить директиву Hadolint (`DL3008` — отказ от привязки к исчезающим ревизиям `apt` в пользу digest базового образа + свежих патчей Debian) по правилам R3 §3.5 и отразить в `ops/deployment/security-exceptions.md` / `ops/deployment/dependency-patches.md`.
- **Образ `runtime` (`Dockerfile`):**
  - `osmium-tool` в `runtime` **не** устанавливается;
  - в инструкцию `COPY` словаря словоформ (`src/modules/search/word-forms/`) добавить `LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` рядом с `word-forms.v1.csv` и `PROVENANCE.md` (`O-OC-LIC`).

### 2.3 Кроссплатформенный модульный тест (`tests/unit/public-photos-config.test.ts`)
- Исправить ожидание результата `readPublicPhotoDirectory` (использующего платформенный `path.resolve(...)`), чтобы тест не сравнивал Windows-путь `C:\data\public-photos` с POSIX-строкой `'/data/public-photos'` и детерминированно проходил как в Linux CI, так и локально на Windows.

---

## 3. Вне границ slice (Explicit out of scope)

- Разделение суперпользователя и runtime-роли PostgreSQL, настройки пула `pg`, `restart: unless-stopped` и переделка `rotate-backups.sh` — **PH2**.
- Проброс `BUYER_REPORTS_LOCAL_TESTING=1`, фильтрация логов Caddy, HSTS, `preflight-rules`, регистрация `setWebhook`, генерация Web Push VAPID-ключей и обновление runbook импорта адресов — **PH3**.
- Проверка `isPilotSellerAllowed` на фото/адресах/пушах, лимиты `contact_verification_challenges`, `public-rate-limit`, `sameOrigin`, правка схемы вебхука Telegram и `identity:purge` — **PH4**.
- Исправление 5 запросов `offers.deleted_at IS NULL`, фонового обновления `S-TG-CONTACT`, освобождение квоты 50 фото и семафор памяти Sharp — **PH5**.
- Возврат UI-доступа к пакетному созданию карточек `/seller/batch` — **PH5b**.
- Любые миграции БД, изменения продуктовой бизнес-логики, маршрутов API, UI-компонентов, стилей и текстов интерфейса.

---

## 4. Затрагиваемые закрытые contracts (`PROJECT_RULES.md` §4)

| Закрытый контракт | Влияние в PH1 и соблюдение §4 |
|---|---|
| `r3-deployment-preparation` (`v0.0.73`) | **Гарантии сохраняются:** двухцелевая сборка (`runtime` и `tools`) из одного `pnpm-lock.yaml`, непривилегированный `USER 1000:1000`, отсутствие секретов и dev-артефактов в слоях, неизменный `GET /api/health`, проверка `Hadolint` и `Trivy` по правилам R3 §3.5. Срабатывает записанный в `ops/deployment/security-exceptions.md` триггер пересмотра перед хостингом/выходом новых пакетов Debian: ломкий пиннинг `=version` заменяется на `apt-get upgrade` поверх digest-образа, а добавление `osmium-tool` только в `tools` с явной записью `DL3008` фиксируется в `dependency-patches.md` / `security-exceptions.md`. |
| `perf-photos` (`v0.0.142`) | Runtime-логика `public-photos.config.ts` и синхронизации фото не затрагивается; правится только платформенное утверждение в `tests/unit/public-photos-config.test.ts`. |
| `address-directory` (`v0.0.44`) и `O-OC-LIC` | Код импорта и словаря словоформ не меняется; `tools` получает системный бинарник `osmium`, а `runtime` — лицензионный файл `LICENSE-OPENCORPORA-CC-BY-SA-3.0.md`. |

Конфликтов с закрытым пользовательским или архитектурным поведением нет; отдельной ревизии бизнес-контрактов не требуется.

---

## 5. Ожидаемые модули и границы изменения

- Корневые манифесты пакетов: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` (плюс только при строгой необходимости совместимости типов с патчем Next.js `16.4.x` — минимальная адаптация конфигурации/типов без изменения runtime-поведения).
- Контейнерная сборка и документация патчей/сканов R3: `Dockerfile`, `ops/deployment/dependency-patches.md`, `ops/deployment/security-exceptions.md`.
- Модульный тест: `tests/unit/public-photos-config.test.ts`.

---

## 6. Risk flags (`PROJECT_RULES.md` §5)

| Риск-флаг | Присутствует | Меры контроля в PH1 |
|---|---|---|
| `DB migration` | **нет** | 0 изменений схемы и миграций |
| `public API` | **нет** | Ни один HTTP-маршрут или контракт ответа не меняется |
| `auth/security/privacy` | **да** | Закрытие CVE/GHSA в `next` и `zod`, обновление ОС-пакетов Debian в `Dockerfile`, проверка `pnpm audit --prod` (`0` уязвимостей), прогон `Hadolint` и `Trivy` (уязвимости, секреты, misconfig) на обоих образах |
| `concurrency/atomicity` | **нет** | Транзакции и фоновые воркеры не затрагиваются |
| `data loss` | **нет** | Данные и тома не затрагиваются |
| `external service` | **нет** | Новых внешних сервисов не вводится (`PROJECT_RULES.md` §10.1) |

---

## 7. Acceptance criteria

1. `pnpm install --frozen-lockfile` завершается успешно; в `pnpm-lock.yaml` пакет `next` обновлён до `>= 16.4.6` единообразно (включая зависимость `medeo-font`), `eslint-config-next` синхронизирован с версией `next`, `zod` обновлён до `>= 4.6.7`.
2. `pnpm audit --prod` сообщает **0 уязвимостей** всех уровней (`0 critical, 0 high, 0 moderate, 0 low`); полный `pnpm audit` сообщает **`0 critical` и `0 high`**.
3. Чистая сборка без кэша `docker build --no-cache --platform linux/amd64 --target runtime` и `docker build --no-cache --platform linux/amd64 --target tools` завершается успешно (`exit 0`); оба финальных образа работают от `USER 1000:1000` и не содержат секретов или исключённых `.dockerignore` каталогов.
4. В собранном контейнере `tools` команда `osmium --version` выполняется с кодом `0`; в собранном контейнере `runtime` бинарник `osmium` отсутствует, а файл `/app/src/modules/search/word-forms/LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` присутствует рядом с `word-forms.v1.csv` и `PROVENANCE.md`.
5. `Dockerfile` проходит `Hadolint` без необработанных `error`/`warning`, а сканирование `Trivy` со свежей базой (< 24 ч) для `runtime`, `tools` и `Dockerfile` подтверждает `0` секретов и отсутствие открытых `HIGH`/`CRITICAL` уязвимостей с доступным исправлением; сводка обновлена в `ops/deployment/dependency-patches.md` и `ops/deployment/security-exceptions.md`.
6. `tests/unit/public-photos-config.test.ts` использует платформенно-корректную проверку путей и проходит без привязки к только-POSIX `path.resolve`.
7. Полный регрессионный прогон (`pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build`, `pnpm test:e2e`) и branch CI (`KAIDA verify`, `CodeQL`, `Dependency review`) полностью зелёные.
8. Продуктовое поведение П1, П2 и оператора, схема БД, CSS и словари локализации не изменены.

---

## 8. План автоматической верификации (`PROJECT_RULES.md` §7)

- **Аудит зависимостей:** `pnpm audit --prod` и `pnpm audit` + проверка `pnpm why next zod`.
- **Статический контроль и тесты:** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:integration` (PostgreSQL 18), `pnpm build`, `pnpm test:e2e`.
- **Контейнерная сборка и сканеры безопасности (на Linux Docker):**
  - чистая сборка `docker build --no-cache` для `tools` и `runtime`;
  - смоук-проверка содержимого образов (`id -u`/`id -g` = `1000`, `osmium --version` в `tools`, отсутствие `osmium` и наличие `LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` в `runtime`);
  - прогон `Hadolint` и `Trivy` (`vuln,secret,misconfig`) для `Dockerfile`, `runtime` и `tools`.
- **Branch CI:** зелёные `KAIDA verify`, `CodeQL` и `Dependency review` на финальном SHA ветки.

---

## 9. Сценарий ручной приёмки PO (`PROJECT_RULES.md` §7)

Пользовательский интерфейс и продуктовое поведение не меняются (`PROJECT_RULES.md` §7: для инфраструктурных/зависимостных правок без изменения runtime-поведения UI-приёмка по скриншотам не требуется). На приёмку PO передаётся короткая сводка доказательств:
1. вывод `pnpm audit --prod` (`0` уязвимостей) и полного `pnpm audit` (`0 critical, 0 high`);
2. результат чистой сборки обоих Docker-образов (`runtime` и `tools`), проверки `osmium --version` и сканирования `Hadolint` / `Trivy`;
3. ссылки на зелёный branch CI и вердикт `KAIDA Controller` (при желании PO также может локально на Windows выполнить `pnpm vitest run tests/unit/public-photos-config.test.ts`).

---

## 10. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `db73761`.

| Что записать | Содержание |
|---|---|
| **Шаги и основание** | Прямые пользовательские экраны П1/П2 не меняются. Косвенно обеспечивается техническая основа шагов [`X-08`](../../product/CUSTOMER_JOURNEY_MAP.md#x-08) («Вход и допуск реальных пользователей» — устранение известных CVE в runtime-зависимостях и воспроизводимая сборка контейнеров) и [`P2-02`](../../product/CUSTOMER_JOURNEY_MAP.md#p2-02) («Первая торговая точка и адрес» — наличие `osmium-tool` в `kaida-tools` разблокирует импорт адресного справочника Алматы в шаге `PH3`). |
| **Мнение автора** | **Неприменимо (технический срез сборки и безопасности без изменения пользовательского пути).** Все закрытые пользовательские сценарии П1 и П2 сохраняются один в один и подтверждаются полным регрессионным набором E2E/integration тестов. |
| **Решение при расхождении** | Расхождений с CJM и закрытыми продуктовыми контрактами нет. |

---

## 11. Закрытие

- **Статус:** `CLOSED` (2026-12-20)
- **PR:** `#363` (`slice/pilot-deps-docker-build` → `main`, head `e3ffa9f74974329b45471447feb2f90f1aff4b8d`)
- **Merge SHA (`main`):** `c20a58a943b54f8bfed678474e17fa775403cb22`
- **Branch CI (`e3ffa9f`):** `KAIDA verify` `50665902768` / `50665830688` PASS (`1 140` unit, `631` integration, `593` E2E), `CodeQL` `50665902841` PASS, `Dependency review` `50665902770` PASS.
- **Merged-main CI (`c20a58a`):** `KAIDA verify` `50669642809` PASS, `CodeQL` `50669642727` PASS, `OpenSSF Scorecard` `50669642717` PASS.
- **KAIDA Controller:** `IMPLEMENTATION APPROVED FOR MANUAL ACCEPTANCE` (`e3ffa9f`) → `CHECKPOINT APPROVED` (`c20a58a`); техническое закрытие и записи `E-R3-OS` / `E-PH1-DL3008` делегированы и приняты PO 2026-12-20.
- **Annotated checkpoint tag (`origin`):** `v0.0.155-pilot-deps-docker-build` (`32999005ad1422c5ff2741deef7a08aebfabb156 -> c20a58a943b54f8bfed678474e17fa775403cb22`).
