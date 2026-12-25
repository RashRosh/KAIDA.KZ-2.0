# Пилотный периметр VPS, лимиты и расписания хранения данных (P3)

Краткий пошаговый runbook для оператора VPS в Казахстане (бюджет 0 ₸, один процесс Next.js + PostgreSQL 18 + Caddy, без внешних WAF/CDN/Redis).
Дополняет [DEPLOYMENT.md](DEPLOYMENT.md), [BACKUP_RESTORE.md](BACKUP_RESTORE.md) и [AUTH_OTP_SOURCE.md](AUTH_OTP_SOURCE.md).

---

## 1. Сводка сроков хранения (`O-ABUSE` 2A)

| Данные | Срок хранения | Механизм |
|---|---|---|
| Хэши IP запросов OTP | **24 ч** | Контейнер `otp-source-cleanup` (`otp-source:maintenance worker`, каждые 5 мин) |
| События поиска (`search_events`) | **90 дней** | Ежедневный `pnpm search-events:purge` (`03:15`) |
| Клики покупателей (`buyer_action_events`) | **90 дней** | Ежедневный `pnpm buyer-action-events:purge` (`03:15`) |
| Закрытые жалобы и завершённые снятия | **1 год (365 дней)** | Ежедневный `pnpm moderation:purge` (`03:15`); открытые жалобы, активные снятия, `visit_outcomes` и `photos` не удаляются никогда |
| Архивные карточки продавца (`S-ARCHIVE`) | **30 дней** после переноса в архив (`ARCHIVE_RETENTION_HOURS=720`, перенос — `ACTUALITY_ARCHIVE_HOURS=336`) | Ежедневный `pnpm offers:archive-purge` (`03:15`, `--dry-run` только считает): мягкое удаление (`offers.deleted_at`); выключенные и снятые оператором карточки, `photos`, файлы `PHOTO_STORAGE_DIR` и жалобы не удаляются никогда |
| Логи Caddy / Docker / задач очистки | **30 дней** | Caddy `roll_keep_for 720h`, Docker `json-file` (`10m × 3`), `logrotate` (`rotate 30`) |
| Ежедневные R2-бэкапы БД и фото | **14 дней** по умолчанию (14–30 дней через `KAIDA_BACKUP_RETENTION_DAYS`) | Ежедневный `rotate-backups.sh` (`04:00`), последняя валидная копия с `manifest.json` не удаляется никогда |

---

## 2. Настройка DNS (Cloudflare DNS-only)

1. Создайте `A`-запись для `KAIDA_PUBLIC_DOMAIN` на публичный IPv4 вашего VPS.
2. **Обязательно оставьте режим DNS-only (серое облако / Proxy status: DNS only).**
3. **Не включайте проксирование Cloudflare (оранжевое облако)** без отдельной проверки и списка доверенных прокси-подсетей: `Caddyfile.vps` доверяет прямому TCP-подключению (`{http.request.remote.host}`) и безусловно удаляет входящие `Forwarded`, `X-Forwarded-For`, `X-Real-IP`.

---

## 3. Подготовка env, импорт адресов Алматы, привязка Telegram и запуск боевого стека VPS

На самом хосте VPS **не требуются** установленные Node.js и `pnpm` — все одноразовые команды выполняются внутри собранного контейнера `tools`.

1. Скопируйте `ops/deployment/env.template` в файл **вне репозитория**, например `/etc/kaida/pilot.env` (`chmod 600 /etc/kaida/pilot.env`), и соберите образы:
   ```bash
   COMPOSE="docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env"
   $COMPOSE --profile tools build tools
   $COMPOSE build app
   ```
2. Сгенерируйте бесплатную пару VAPID-ключей для браузерных Web Push напоминаний продавцам (без Node на хосте):
   ```bash
   $COMPOSE --profile tools run --rm tools pnpm push:generate-vapid
   ```
3. Заполните в `/etc/kaida/pilot.env` (`chmod 600`):
   - `KAIDA_DB_USER=kaida_deploy`, `KAIDA_DB_PASSWORD=<16+ букв/цифр>`, `KAIDA_DB_NAME=kaida_deploy` — учётные данные владельца схемы/мигратора (передаются только в `postgres` и одноразовый профиль `tools`);
   - `KAIDA_APP_DB_USER=kaida_app`, `KAIDA_APP_DB_PASSWORD=<отдельные 16+ букв/цифр>` — ограниченная runtime-роль БД без прав `SUPERUSER`/`BYPASSRLS`/DDL для контейнеров `app`, `otp-source-cleanup` и задач очистки;
   - `KAIDA_PUBLIC_DOMAIN=<ваш-домен>` (обязателен на боевом VPS; включает fail-closed проверки `trusted-proxy`, `BUYER_REPORTS_LOCAL_TESTING=1` и `WEB_PUSH_VAPID_*`);
   - `IDENTITY_OTP_HMAC_SECRET_HEX` — случайные 64 hex-символа;
   - `IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX` — **отдельные** случайные 64 hex-символа (должны отличаться от `IDENTITY_OTP_HMAC_SECRET_HEX`);
   - `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy`, `IDENTITY_OTP_SOURCE_INGRESS=isolated-proxy`, `IDENTITY_OTP_SOURCE_KEY_GENERATION=pilot-2026-12`;
   - `PUBLIC_RATE_LIMIT_MODE=trusted-proxy`;
   - `BUYER_REPORTS_LOCAL_TESTING=1` (включает проверенные «Исход визита», жалобы покупателей и рейтинг продавца);
   - `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT=mailto:propenza@gmail.com` (из шага 2);
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_BOT_WEBHOOK_SECRET` (32+ URL-safe символа);
   - `MODERATION_RETENTION_DAYS=365`, `KAIDA_BACKUP_RETENTION_DAYS=14`;
   - На первом запуске оставьте `SEARCH_EVENTS_ORIGIN=dev`, `BUYER_ACTION_EVENTS_ORIGIN=dev`, `PURGE_SCHEDULER_VERIFIED=` (пусто).
4. Поднимите PostgreSQL, примените миграции, создайте ограниченную runtime-роль БД и загрузите каталог Production KB:
   ```bash
   $COMPOSE up -d --wait postgres
   $COMPOSE --profile tools run --rm tools pnpm db:migrate
   $COMPOSE --profile tools run --rm tools pnpm db:provision-app-role
   $COMPOSE --profile tools run --rm tools pnpm db:import:production-kb
   ```
5. Скачайте официальную выгрузку OpenStreetMap Казахстана (Geofabrik), проверьте контрольную сумму и загрузите адресный справочник Алматы (`O-ADDR-IMPORT`, использует `osmium-tool` внутри `tools`):
   ```bash
   sudo install -d -m 0755 -o "$(id -u)" -g "$(id -g)" /var/tmp/kaida-osm
   OSM_URL="https://download.geofabrik.de/asia/kazakhstan-latest.osm.pbf"
   curl -fLR --retry 4 --retry-delay 3 -o /var/tmp/kaida-osm/kazakhstan.osm.pbf "$OSM_URL"
   curl -fL --retry 4 --retry-delay 3 -o /var/tmp/kaida-osm/kazakhstan.osm.pbf.md5 "${OSM_URL}.md5"
   test "$(awk '{print $1}' /var/tmp/kaida-osm/kazakhstan.osm.pbf.md5 | head -1)" = "$(md5sum /var/tmp/kaida-osm/kazakhstan.osm.pbf | awk '{print $1}')"
   OSM_SHA256="$(sha256sum /var/tmp/kaida-osm/kazakhstan.osm.pbf | awk '{print $1}')"
   OSM_LAST_MOD="$(curl -fsSLI "$OSM_URL" | tr -d '\r' | awk 'BEGIN{IGNORECASE=1} /^last-modified:/ {sub(/^[^:]+:[ ]*/, ""); val=$0} END{print val}')"
   test -n "$OSM_LAST_MOD"
   OSM_TS="$(date -u -d "$OSM_LAST_MOD" +%Y-%m-%dT%H:%M:%SZ)"
   $COMPOSE --profile tools run --rm -v /var/tmp/kaida-osm:/osm:ro tools \
     pnpm db:import:addresses -- \
       --pbf /osm/kazakhstan.osm.pbf \
       --source-url "$OSM_URL" \
       --checksum "$OSM_SHA256" \
       --source-timestamp "$OSM_TS"
   rm -rf /var/tmp/kaida-osm
   ```
6. Пройдите онлайн-проверку `deploy:preflight`, запустите рабочий стек и зарегистрируйте HTTPS-вебхук Telegram-бота (команда никогда не печатает токен бота или `secret_token`):
   ```bash
   $COMPOSE --profile tools run --rm tools pnpm deploy:preflight
   $COMPOSE up -d --wait app otp-source-cleanup caddy
   $COMPOSE --profile tools run --rm tools pnpm telegram:webhook:set
   ```
7. Убедитесь, что `app` не слушает порт на хосте (`ss -tlnp | grep 3400` пусто), а `postgres`, `app`, `otp-source-cleanup` и `caddy` запущены с `restart: unless-stopped` (`docker ps`).

---

## 4. Установка расписаний (`systemd` или `cron`) и `logrotate`

Резервные копии содержат телефоны и активные сессии, поэтому каталог `/var/backups/kaida` создаётся строго с правами **`0700`** (`install -d -m 0700`). Скрипт `rotate-backups.sh` на VPS работает полностью автономно через `docker` и образ `kaida-tools` (`--network none`, без установки Node.js/`pnpm` на хост VPS и без монтирования `/var/run/docker.sock`).

### Вариант A: `systemd` (рекомендуется)
```bash
sudo install -d -m 0750 /var/log/kaida
sudo install -d -m 0700 /var/backups/kaida
sudo cp ops/deployment/schedules/systemd/kaida-purge-daily.* /etc/systemd/system/
sudo cp ops/deployment/schedules/systemd/kaida-backup-daily.* /etc/systemd/system/
sudo cp ops/deployment/schedules/logrotate/kaida /etc/logrotate.d/kaida
sudo chmod 644 /etc/logrotate.d/kaida
sudo systemctl daemon-reload
sudo systemctl enable --now kaida-purge-daily.timer kaida-backup-daily.timer
sudo systemctl list-timers 'kaida-*'
```

Создайте `/etc/kaida/backup.env` (`chmod 600`) для ежедневных бэкапов:
```bash
KAIDA_BACKUP_ROOT=/var/backups/kaida
KAIDA_BACKUP_RETENTION_DAYS=14
KAIDA_DB_CONTAINER=kaida-deploy-check-postgres-1
KAIDA_PHOTOS_HOST_DIR=/var/lib/docker/volumes/kaida-deploy-check_photos/_data
KAIDA_TOOLS_IMAGE=kaida-tools:local
```

### Вариант B: `cron` (если нет `systemd`)
```bash
sudo install -d -m 0750 /var/log/kaida
sudo install -d -m 0700 /var/backups/kaida
sudo cp ops/deployment/schedules/cron/kaida-maintenance.cron /etc/cron.d/kaida-maintenance
sudo chmod 644 /etc/cron.d/kaida-maintenance
sudo cp ops/deployment/schedules/logrotate/kaida /etc/logrotate.d/kaida
sudo chmod 644 /etc/logrotate.d/kaida
```

---

## 5. Проверка готовности и включение `organic` (`O-D0-ORG`)

1. Выполните dry-run проверку всех четырёх purge-команд, preflight и здоровья `otp-source-cleanup`:
   ```bash
   $COMPOSE --profile tools run --rm tools pnpm deploy:verify-retention
   ```
2. Проверьте dry-run ротации бэкапов:
   ```bash
   sh -eu -c 'set -a && . /etc/kaida/backup.env && set +a && /opt/kaida/ops/deployment/scripts/rotate-backups.sh --dry-run'
   ```
3. Только после успешного `Retention and perimeter verification PASSED.` обновите `/etc/kaida/pilot.env`:
   ```bash
   PURGE_SCHEDULER_VERIFIED=yes
   SEARCH_EVENTS_ORIGIN=organic
   BUYER_ACTION_EVENTS_ORIGIN=organic
   ```
   и перезапустите `app` и проверьте `deploy:preflight`:
   ```bash
   $COMPOSE --profile tools run --rm tools pnpm deploy:preflight
   $COMPOSE up -d --wait app
   ```

---

## 6. Важное напоминание после любого R2 restore

После восстановления БД из бэкапа (`pnpm backup:restore`) **до** открытия живого OTP-трафика с `IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy` обязательно выполните процедуру карантина из [AUTH_OTP_SOURCE.md](AUTH_OTP_SOURCE.md):
```bash
$COMPOSE --profile tools run --rm tools pnpm otp-source:maintenance quarantine
$COMPOSE --profile tools run --rm tools pnpm otp-source:maintenance sweep
```
Дождитесь завершения 15-минутной паузы карантина, после чего запускайте рабочий трафик.
