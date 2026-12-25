# PH6 (`pilot-linux-docker-verification`) — Отчёт контрольной верификации Linux Docker-стека в лимите 4 ГБ RAM

- **Дата прогона:** `2026-12-25`
- **Проверяемый код (`main`):** `405bd673980ed0d4ca787fd98261105a564019c8` (`v0.0.160-pilot-seller-batch-access`, после закрытия всей кодовой очереди `P1–P3` и `PH1–PH5b`)
- **Среда прогона:** нативный Linux `x86_64` (`Linux 6.18.65`, Docker Engine `29.10.0`, `4 vCPU`), с жёстким ограничением памяти контейнеров под профиль целевого пилотного VPS **PS.kz Basic-3 (`4 vCPU / 4 ГБ RAM / 80 ГБ SSD`)**:
  - `postgres`: `mem_limit: 1024m`
  - `app`: `mem_limit: 1536m`
  - `otp-source-cleanup`: `mem_limit: 256m`
  - `caddy`: `mem_limit: 256m`
  - **Суммарный жёсткий потолок контейнеров:** `3072 MiB` (`3.0 GiB` — оставляет `1.0 GiB` запаса для ОС Linux на 4-гигабайтном VPS).
- **Итоговый вердикт:** **PASS (0 дефектов, 0 правок кода, технический стоп на аренду пилотного VPS снят).**

---

## 1. Чистая сборка Linux Docker без кэша (`--no-cache`)

| Таргет `Dockerfile` | Время сборки (`--no-cache`) | Image ID | Размер образа | Пользователь | Проверенные артефакты внутри образа |
|---|---:|---|---:|---|---|
| `tools` (`kaida-tools:ph6`) | `132 с` | `sha256:ccf938286362192edfa2ea96a70f56726905702da113e2e56548860d3ec9e5f1` | `1,176,326,824` Б (`1.10 GiB`) | `uid=1000(node) gid=1000(node)` | `osmium version 1.18.0` (`O-ADDR-IMPORT`), все CLI-скрипты и миграции |
| `runtime` (`kaida-app:ph6`) | `165 с` | `sha256:d29b6ca27f8289f77709e3d1760741865439c026a2b8154c1e0ef6a62c01a1b2` | `1,206,099,520` Б (`1.12 GiB`) | `uid=1000(node) gid=1000(node)` | `77/77` маршрутов Next.js `16.4.6`, `src/modules/search/word-forms/LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` (`2224` Б), встроенный `HEALTHCHECK` на `/api/health` |

Обе сборки прошли с нуля без кэша, без сбоев репозиториев Debian и без ручных обходов.

---

## 2. Инициализация боевого VPS-стека, права БД, Preflight, Retention и Caddy

1. **Миграции и словарь словоформ (`db:migrate` от роли мигратора `kaida_ph6_migrator`):**
   - Успешно применены все `46` миграций (`0000..0045`) на чистую PostgreSQL 18 (`postgres:18@sha256:fc973eb97c...`).
   - Синхронизирован словарь словоформ: `10 931` форма в `853` группах.
2. **Изолированная роль приложения (`db:provision-app-role`):**
   - Создана роль `kaida_ph6_app` (`rolsuper=f`, `rolbypassrls=f`, `rolcreatedb=f`, `rolcreaterole=f`).
   - Негативные проверки DDL под `kaida_ph6_app`:
     - `CREATE TABLE should_fail_ph6 (id int);` → `ERROR: permission denied for schema public` (**PASS**).
     - `DROP TABLE users;` → `ERROR: must be owner of table users` (**PASS**).
3. **Production KB v2 (`db:import:production-kb`, выполнен дважды для проверки идемпотентности):**
   - Оба прогона: `Production KB import complete: 985 products, 985 aliases, 44 categories.` (**PASS**).
4. **Бесплатные Web Push ключи (`ops/deployment/generate-vapid.ts`):**
   - Свежая пара ключей `WEB_PUSH_VAPID_PUBLIC_KEY` / `WEB_PUSH_VAPID_PRIVATE_KEY` сгенерирована внутри `kaida-tools:ph6` и передана в боевой конфиг.
5. **Запуск всех 4 сервисов (`postgres`, `app`, `otp-source-cleanup`, `caddy` с немодифицированным `ops/deployment/Caddyfile.vps`):**
   - Все 4 контейнера перешли в статус `healthy` / `Up`.
6. **Проверка `pnpm deploy:preflight` (позитив + 3 негативных fail-closed сценария):**
   - **Позитивный прогон** с полным боевым конфигом (`KAIDA_PUBLIC_DOMAIN=pilot.kaida.kz`, `BUYER_REPORTS_LOCAL_TESTING=1`, `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy`, `IDENTITY_OTP_SOURCE_INGRESS=isolated-proxy`, `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`, `OTP_DELIVERY_MODE=telegram`, `SEARCH_EVENTS_ORIGIN=organic`, `BUYER_ACTION_EVENTS_ORIGIN=organic`, `PURGE_SCHEDULER_VERIFIED=yes`, `WEB_PUSH_VAPID_*`, раздельные `KAIDA_DB_USER` / `KAIDA_APP_DB_USER`) — **PASS** (`46` миграций, Production KB `985/985/44`, heartbeat воркера `otp-source-cleanup` здоров, роль БД `DML-only`).
   - **Негативные fail-closed отказы (все 3 отклонены с ненулевым кодом):**
     - `PUBLIC_RATE_LIMIT_MODE=off` при заданном `KAIDA_PUBLIC_DOMAIN` → **REFUSED**;
     - `BUYER_REPORTS_LOCAL_TESTING=0` при заданном `KAIDA_PUBLIC_DOMAIN` → **REFUSED**;
     - `KAIDA_APP_DB_USER=kaida_ph6_migrator` (совпадение с мигратором) → **REFUSED**.
7. **Проверка `pnpm deploy:verify-retention`:**
   - **PASSED:** успешно прошли dry-run всех 5 задач очистки (`search_events` 90 дн., `buyer_action_events` 90 дн., `moderation` 365 дн., архив карточек 336/720 ч, `identity` 24 ч) и проверка живого heartbeat воркера `otp-source-cleanup`.
8. **Проверка живого периметра `ops/deployment/Caddyfile.vps` и перезапуска PostgreSQL:**
   - `GET /api/health` через Caddy HTTPS: `HTTP/2 200`, `{"status":"ok"}`, `cache-control: no-store`, `strict-transport-security: max-age=31536000`, `x-content-type-options: nosniff`, `x-frame-options: DENY`.
   - Защита размера JSON-тела: `POST` `300 КБ` JSON на `/api/offers/.../action-events` → **`413`** (лимит `256KB` сработал на уровне Caddy).
   - Очистка журналов доступа (`/var/log/caddy/access.log`): после запроса с `Cookie`, `Authorization`, `X-Telegram-Bot-Api-Secret-Token`, `X-Forwarded-For`, `X-Kaida-Client-IP` и параметрами `?q=...&lat=...&lng=...&token=...&phone=...` подтверждено **`0` утечек** любого из этих значений и полей `remote_ip` / `client_ip`.
   - Политика перезапуска PostgreSQL: `RestartPolicy.Name = unless-stopped`; после принудительного `docker restart kaida-ph6-check-postgres-1` сервис автоматически восстановил ответ `GET /api/health` → `200`.
   - Статическая раздача публичных фото (`/srv/public-photos` read-only): после публикации тестовой карточки `GET /media/photos/<id>/display` через Caddy вернул `200`, `content-type: image/webp`, `cache-control: public, max-age=86400, immutable` (`590 514` Б).

---

## 3. Стресс-тест 5×50 МП фото в лимите 4 ГБ RAM и R2-безопасное освобождение квоты

Проведены три серии параллельных (`Promise.all`) загрузок через живой Caddy → `kaida-app:ph6` (`mem_limit: 1536m`, `PHOTO_PROCESS_MAX_CONCURRENT = 2`, однократный декод Sharp, `sharp.cache(false)`, `sharp.concurrency(1)`):

| Сценарий (5 одновременных файлов `8000×6250`, EXIF Orientation=6 + GPS) | Размер 1 файла | Результат HTTP | Время серии | Пик RAM контейнера `app` (`cgroup memory.peak` из `1536 MiB`) | `OOMKilled` / `RestartCount` |
|---|---:|---|---:|---:|---|
| 1. 5×50 МП JPEG (базовые) | `0.28 MiB` | `5/5` → `201 Created` | `1.58 с` | `180.6 MiB` (`11.8%`) | `false` / `0` |
| 2. 5×50 МП высокоэнтропийный JPEG (свыше лимита 15 МБ) | `19.63 MiB` | `5/5` → `413 PHOTO_TOO_LARGE` | `0.67 с` | `194.5 MiB` (`12.7%`) | `false` / `0` |
| 3. 5×50 МП высокоэнтропийный JPEG (реалистичный тяжёлый кадр) | `8.34 MiB` (`41.7 MiB` залпом) | `5/5` → `201 Created` | `3.37 с` | **`372.2 MiB` (`24.2%`)** | **`false` / `0`** |

- **Суммарное потребление RAM всеми 4 контейнерами после реалистичного стресс-теста 5×50 МП:** `app` `363.6 MiB` + `postgres` `43.5 MiB` + `caddy` `62.8 MiB` + `otp-source-cleanup` `59.8 MiB` = **`529.7 MiB` из `4096 MiB` (`12.9%` от RAM PS.kz Basic-3)** — более `3.5 ГБ` свободного запаса.
- **Качество и приватность фото:** все загруженные фото повёрнуты по EXIF Orientation=6, приведены к `display ≤ 1600 px` / `thumb ≤ 480 px` в формате WebP, все EXIF/GPS-метаданные удалены (`0` утечек).
- **Освобождение квоты 50 фото без нарушения R2:** `DELETE /api/seller/photos/<id>` вернул `200 {"released":true}`, в БД записано `released_at IS NOT NULL`, а файлы `.display.webp` и `.thumb.webp` в `PHOTO_STORAGE_DIR` остались на диске нетронутыми.

---

## 4. Полный цикл «автономный бэкап → ротация → чистое восстановление → проверка»

1. **Автономный бэкап и ротация (`ops/deployment/scripts/rotate-backups.sh --mode docker` при урезанном `PATH=/usr/sbin:/usr/bin:/sbin:/bin`, `pnpm` отсутствует):**
   - Создан полный R2-бэкап `kaida-backup-20261225-143053` через `docker exec` (атомарный `REPEATABLE READ` snapshot) + одноразовый `--network none` контейнер `kaida-tools:ph6`: `52` таблицы, `46` миграций, `10` строк `photos`, `20` WebP-файлов (`0` orphan, `0` skipped), `3 002 444` Б.
   - Права доступа: каталог бэкапов `0700`, каталог копии `0700`.
   - Автоматически удалены 2 просроченные фиктивные копии (`> 14 дн.`, `kept=1, deleted=2`).
   - Проверен защитный инвариант: при искусственном состаривании единственной оставшейся валидной копии повторный `--prune-only` сохранил её (`kept=1, deleted=0`).
2. **Чистое восстановление в изолированный контейнер PostgreSQL 18 (`kaida-ph6-restore-pg`) + пустой каталог фото:**
   - `pnpm backup:restore` → `Restore OK and verified: 52 tables, 10 photo rows, 20 photo files (0 orphan files)`.
   - `pnpm backup:verify` → `Verified: 52 tables, 10 photo rows, 20 photo files match the bundle`.
   - Побайтовая сверка `sha256sum` всех `20` WebP-файлов (`10` фото × `display` + `thumb`, включая освобождённое по квоте фото) — **`20/20` точное совпадение, `diff` пуст**.
   - Контрольный SQL в восстановленной БД: `46` миграций, `985` товаров каталога, `1` опубликованное предложение, `10` фото (`1` с `released_at IS NOT NULL`).

---

## 5. Уборка среды и границы проверки

- **Уборка:** все проверочные контейнеры (`kaida-ph6-check-*`, `kaida-ph6-restore-pg`), сети, тома, временные образы (`kaida-app:ph6`, `kaida-tools:ph6`) и временный каталог `/tmp/kaida-ph6` полностью удалены; рабочая dev-БД репозитория не затронута.
- **Границы (выполняется непосредственно на купленном VPS в рамках `O-PAID-INFRA`):**
  - выпуск живого TLS-сертификата Let's Encrypt на боевом домене (`DNS-only`);
  - регистрация боевого Telegram-бота (`pnpm telegram:webhook:set`) с реальным токеном;
  - импорт живого адресного справочника Алматы (`pnpm db:import:addresses` через уже проверенный `osmium 1.18.0` в `kaida-tools`);
  - установка `systemd`/`cron`-таймеров очистки и бэкапов по `docs/ops/PILOT_PERIMETER_RETENTION.md`.
