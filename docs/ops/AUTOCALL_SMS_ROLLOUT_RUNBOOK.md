# AutoCall.kz SMS OTP Rollout & Rollback Runbook

> [!IMPORTANT]
> This feature modifies protected paths (`src/modules/identity/*`, `src/app/api/auth/*`, `drizzle/migrations/*`, `ops/deployment/*`).
> Production deployment MUST be executed strictly via a **manual owner release on VPS** after separate acceptance and security QA. Never bypass `kaida-orca` wrappers or access controls.

## 1. Architecture Summary

- **Verification authority**: ASTAP remains the sole source of truth for OTP generation (6 digits), HMAC-SHA256 digest verification, 5-minute TTL, single-use consumption, 5-attempt lockout, 60s/5-per-15m phone rate limits, and IP `sourceProtection`.
- **AutoCall transport & strict URL pinning**: Calls ONLY `POST https://autocall.kz/api/v1/otp/sms` (strictly pinned `https://autocall.kz/api/v1` with default port, exact `/api/v1` path, zero credentials/query/hash; loopback mocks are refused fail-closed in production and deployment preflight). Uses `Authorization: Bearer`, `Idempotency-Key`, `redirect: 'error'`, and bounded timeout (default `8000` ms). Zero retries on timeout/5xx; zero `callback_url`; zero automatic fallback to Telegram. Only 2xx JSON responses with `channel === 'sms'`, finite numeric `id`, and `status === 'sent' | 'delivered'` are treated as confirmed sent; all other 2xx states (`pending`, `failed`, `expired`, unknown, malformed) fail closed as `ambiguous_timeout`.
- **Pilot budget guard (10/day + 60 total cumulative)**: Migration `0046_sms_otp_guard.sql` creates two zero-PII tables (`auth_otp_sms_dispatches` and `auth_otp_sms_budget_counters`). Under a single global PostgreSQL transaction advisory lock:
  - Enforces 1-SMS-per-`challenge_id` idempotency.
  - Conservatively counts **every** reserved outbound attempt (`pending`, `sent`, `failed`, `ambiguous_timeout`) toward BOTH `AUTOCALL_SMS_DAILY_CAP` (default **`10`** per UTC day) AND `AUTOCALL_SMS_TOTAL_CAP` (default **`60`** cumulative lifetime attempts across all UTC days, surviving UTC day rollover, retention purge, and container restarts).
  - At the standard BRONZE SMS tariff (~18 ₸/SMS), the 60-SMS cumulative pilot cap limits worst-case spend to **~1 080 ₸** (well inside the 2 238 ₸–3 100 ₸ pilot budget). Never auto-increase caps; only the owner raises them explicitly in `/etc/kaida/pilot.env`.
- **Explicit channel model**:
  - `OTP_DELIVERY_MODE=sms_telegram` (recommended for pilot): SMS is primary; users can explicitly click «Получить код в Telegram» / «Кодты Telegram арқылы алу» as a reserve channel. One request = strictly one channel.
  - `OTP_DELIVERY_MODE=sms`: SMS only (Telegram OTP disabled; Seller Telegram contact linking remains active if Telegram bot vars are set).
  - `OTP_DELIVERY_MODE=telegram`: Instant rollback mode (existing Telegram-only flow).

## 2. Production `/etc/kaida/pilot.env` Variables (Owner Root-Only, No-Echo Secret Entry)

Keep `/etc/kaida/pilot.env` root-owned with permissions `0600` (never commit, never paste secrets into chat, CLI arguments, logs, or shell history).

Set non-secret pilot parameters in `/etc/kaida/pilot.env`:

```env
OTP_DELIVERY_MODE=sms_telegram
AUTOCALL_API_BASE_URL=https://autocall.kz/api/v1
AUTOCALL_SMS_BRAND=
AUTOCALL_SMS_DAILY_CAP=10
AUTOCALL_SMS_TOTAL_CAP=60
AUTOCALL_SMS_TIMEOUT_MS=8000
```

Write `AUTOCALL_API_TOKEN` without echoing to terminal or recording in shell history (token must be scoped in AutoCall dashboard ONLY to `POST /otp/{channel}` and pinned to the VPS egress IP):

```bash
umask 077
read -rsp "AUTOCALL_API_TOKEN: " AUTOCALL_API_TOKEN; echo
grep -v '^AUTOCALL_API_TOKEN=' /etc/kaida/pilot.env > /etc/kaida/pilot.env.tmp
printf 'AUTOCALL_API_TOKEN=%s\n' "$AUTOCALL_API_TOKEN" >> /etc/kaida/pilot.env.tmp
unset AUTOCALL_API_TOKEN
chmod 600 /etc/kaida/pilot.env.tmp
mv /etc/kaida/pilot.env.tmp /etc/kaida/pilot.env
```

Keep existing `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, and `TELEGRAM_BOT_WEBHOOK_SECRET` intact so both explicit Telegram OTP reserve and Seller Telegram contact linking work seamlessly.

> [!NOTE]
> Start with `AUTOCALL_SMS_BRAND=` empty (or set to `ASTAP` only after checking brand moderation status in the AutoCall dashboard). Keep `AUTOCALL_SMS_DAILY_CAP=10` and `AUTOCALL_SMS_TOTAL_CAP=60` (60 SMS ≈ 1 080 ₸ out of the 2 238 ₸–3 100 ₸ budget); never auto-increase.

## 3. Manual Owner Release & Preflight Sequence

1. **Mandatory pre-release VPS backup (BEFORE applying migration or restarting containers):**
   ```bash
   systemctl start kaida-backup-daily.service
   systemctl show -p Result kaida-backup-daily.service
   ```
   Confirm `Result=success` and verify `manifest.json` exists in the freshly created backup directory before proceeding.
2. Pull the approved release commit/tag on VPS and rebuild `kaida-app` and `kaida-tools` images.
3. Apply migration `0046_sms_otp_guard.sql` via the `tools` container:
   `docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env --profile tools run --rm tools pnpm db:migrate`
4. Explicitly re-provision least-privilege DML grants right after `pnpm db:migrate` so the `kaida_app` runtime role has `SELECT, INSERT, UPDATE, DELETE` on `auth_otp_sms_dispatches` and `auth_otp_sms_budget_counters` before preflight and app restart:
   `docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env --profile tools run --rm tools pnpm db:provision-app-role`
5. Run `pnpm deploy:preflight` in the `tools` container and verify exit code `0` with `INFO autocall-sms-otp: AutoCall.kz SMS OTP (primary) with explicit Telegram reserve is configured...` and zero errors:
   `docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env --profile tools run --rm tools pnpm deploy:preflight`
6. Start/recreate the `app` container:
   `docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env up -d`

## 4. Controlled Single-Phone Live Smoke Test (Owner Approval Required)

> [!CAUTION]
> Execute the single controlled live SMS smoke test on the owner's own phone **ONLY after separate explicit owner approval**. Never send real SMS during automated CI, QA, or unapproved checks.

Perform on the **owner's own single KZ mobile number only**:

1. Verify capability endpoint (no auth required, zero secrets):
   `curl -fsS https://<KAIDA_PUBLIC_DOMAIN>/api/auth/otp/channels`
   Expected: `{"primary":"sms","fallback":"telegram"}`
2. Open the site in a browser, open «Вход в ASTAP», confirm the SMS channel hint is displayed, enter the owner's phone, and click «Получить код».
3. Verify:
   - Exactly **1 SMS** arrives on the owner's phone.
   - AutoCall dashboard shows **1** `/otp/sms` request with `custom_id = astap-login-<challengeId>` and expected tariff charge (~18 ₸).
   - DB check (read-only):
     `SELECT day_utc, purpose, status, created_at, completed_at FROM auth_otp_sms_dispatches ORDER BY created_at DESC LIMIT 5;`
     `SELECT scope, total_attempts, updated_at FROM auth_otp_sms_budget_counters;`
     Shows 1 dispatch row with `status = 'sent'`, `total_attempts = 1`, and zero phone/OTP data.
   - Entering the 6-digit SMS code signs in and sets the `HttpOnly; Secure` session cookie.
4. After 60 seconds, optionally verify the explicit «Получить код в Telegram» button sends only via Telegram (0 new rows in `auth_otp_sms_dispatches`, `total_attempts` unchanged).

## 5. Instant Rollback Plan

### Option A — Config-only rollback (< 30 seconds, no schema rollback needed)
`0046_sms_otp_guard.sql` is purely additive (`auth_otp_sms_dispatches` and `auth_otp_sms_budget_counters` are unused in Telegram mode).
1. In `/etc/kaida/pilot.env`, change:
   `OTP_DELIVERY_MODE=telegram`
2. Run `pnpm deploy:preflight` to confirm Telegram-only config is valid.
3. Restart `app`:
   `docker compose -f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml --env-file /etc/kaida/pilot.env up -d app`
4. Verify `GET /api/auth/otp/channels` returns `{"primary":"telegram","fallback":null}` and login via Telegram Bot works.

### Option B — Full container image rollback
1. Revert `KAIDA_IMAGE_TAG` to the previous verified release tag (with `OTP_DELIVERY_MODE=telegram`).
2. Recreate `app` container; leave additive tables `auth_otp_sms_dispatches` and `auth_otp_sms_budget_counters` in place (safe no-op for older code).
