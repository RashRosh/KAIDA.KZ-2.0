import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkEnvironment,
  checkRuntimeEnvironment,
  decideBindAddress,
  hasErrors,
  SMS_AUTH_NOTICE,
  SMS_TELEGRAM_AUTH_NOTICE,
  TELEGRAM_AUTH_NOTICE,
} from '../../ops/deployment/preflight-rules';

const good = {
  KAIDA_DB_USER: 'kaida_deploy',
  KAIDA_DB_PASSWORD: 'Zx81Qw2Lm9Pr4Tn7Vb3k',
  KAIDA_APP_DB_USER: 'kaida_app',
  KAIDA_APP_DB_PASSWORD: 'Ap92Lm4Qx7Vn3Rt8Kb5w',
  KAIDA_DB_NAME: 'kaida_deploy',
  KAIDA_PHOTOS_DIR: 'C:/kaida-deploy/photos',
  IDENTITY_OTP_HMAC_SECRET_HEX: 'a'.repeat(64),
  IDENTITY_COOKIE_SECURE: 'true',
  SEARCH_EVENTS_ORIGIN: 'test',
  OTP_DELIVERY_MODE: 'telegram',
  TELEGRAM_BOT_TOKEN: '123456789:AAH_preflight_token_000000000000',
  TELEGRAM_BOT_USERNAME: 'kaida_auth_bot',
  TELEGRAM_BOT_WEBHOOK_SECRET: 'w'.repeat(40),
};

const goodRuntime = {
  DATABASE_URL: 'postgresql://kaida_app:Ap92Lm4Qx7Vn3Rt8Kb5w@postgres:5432/kaida_deploy',
  IDENTITY_OTP_HMAC_SECRET_HEX: 'a'.repeat(64),
  IDENTITY_COOKIE_SECURE: 'true',
  SEARCH_EVENTS_ORIGIN: 'test',
  PHOTO_STORAGE_DIR: '/var/kaida/photos',
  OTP_DELIVERY_MODE: 'telegram',
  TELEGRAM_BOT_TOKEN: '123456789:AAH_preflight_token_000000000000',
  TELEGRAM_BOT_USERNAME: 'kaida_auth_bot',
  TELEGRAM_BOT_WEBHOOK_SECRET: 'w'.repeat(40),
};

describe('R3 deployment preflight: published address', () => {
  it('defaults to loopback', () => {
    expect(decideBindAddress(undefined, undefined)).toEqual({ ok: true, mode: 'loopback' });
    expect(decideBindAddress('', undefined)).toEqual({ ok: true, mode: 'loopback' });
    expect(decideBindAddress('127.0.0.1', undefined)).toEqual({ ok: true, mode: 'loopback' });
  });

  it('allows a private address only with the explicit acknowledgement', () => {
    for (const address of ['192.168.1.20', '10.0.0.5', '172.16.4.9', '172.31.255.1']) {
      expect(decideBindAddress(address, undefined).ok).toBe(false);
      expect(decideBindAddress(address, 'no').ok).toBe(false);
      expect(decideBindAddress(address, 'yes')).toEqual({ ok: true, mode: 'private-test' });
    }
  });

  it('refuses wildcards, public addresses, names and IPv6 even with the acknowledgement', () => {
    for (const address of ['0.0.0.0', '::', '::1', '8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.1.1', 'localhost', 'example.com', '300.1.1.1', '192.168.01.1', '192.168.1']) {
      expect(decideBindAddress(address, 'yes').ok, address).toBe(false);
    }
  });
});

describe('R3 + P2 deployment preflight: environment', () => {
  it('passes a complete configuration with Telegram Bot OTP and prints the Telegram auth info', () => {
    const findings = checkEnvironment(good);
    expect(hasErrors(findings)).toBe(false);
    expect(findings.some((finding) => finding.level === 'info' && finding.message === TELEGRAM_AUTH_NOTICE)).toBe(true);

    const runtimeFindings = checkRuntimeEnvironment(goodRuntime);
    expect(hasErrors(runtimeFindings)).toBe(false);
    expect(runtimeFindings.some((finding) => finding.level === 'info' && finding.message === TELEGRAM_AUTH_NOTICE)).toBe(true);
  });

  it.each([
    ['a missing variable', { ...good, KAIDA_DB_USER: undefined }, 'missing'],
    ['a short secret', { ...good, IDENTITY_OTP_HMAC_SECRET_HEX: 'abcd' }, 'secret-format'],
    ['a non-hex secret', { ...good, IDENTITY_OTP_HMAC_SECRET_HEX: 'z'.repeat(64) }, 'secret-format'],
    ['insecure cookies', { ...good, IDENTITY_COOKIE_SECURE: 'false' }, 'cookie-secure'],
    ['organic recording', { ...good, SEARCH_EVENTS_ORIGIN: 'organic' }, 'organic'],
    ['a development database name', { ...good, KAIDA_DB_NAME: 'kaida' }, 'db-name'],
    ['a placeholder password', { ...good, KAIDA_DB_PASSWORD: 'CHANGE_ME' }, 'db-password'],
    ['a protected port', { ...good, KAIDA_APP_PORT: '3000' }, 'port'],
    ['an invalid database user', { ...good, KAIDA_DB_USER: 'user@host' }, 'db-user'],
    ['a wildcard address', { ...good, KAIDA_BIND_ADDRESS: '0.0.0.0', KAIDA_PRIVATE_TEST_ACK: 'yes' }, 'bind-address'],
    ['test OTP mode in deployment', { ...good, OTP_DELIVERY_MODE: 'test' }, 'otp-delivery-mode'],
    ['local-build test OTP override in deployment', { ...good, OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1' }, 'otp-test-override'],
    ['missing Telegram bot token', { ...good, TELEGRAM_BOT_TOKEN: '' }, 'telegram-otp'],
    ['invalid Telegram bot username', { ...good, TELEGRAM_BOT_USERNAME: 'https://t.me/+invite' }, 'telegram-otp'],
    ['short Telegram webhook secret', { ...good, TELEGRAM_BOT_WEBHOOK_SECRET: 'short' }, 'telegram-otp'],
    ['non-loopback http Telegram API URL', { ...good, TELEGRAM_API_BASE_URL: 'http://api.telegram.org' }, 'telegram-otp'],
  ])('refuses %s', (_name, env, code) => {
    const findings = checkEnvironment(env);
    expect(hasErrors(findings)).toBe(true);
    expect(findings.some((finding) => finding.level === 'error' && finding.code === code)).toBe(true);
  });

  it('enforces the same P2 OTP rules in checkRuntimeEnvironment', () => {
    expect(hasErrors(checkRuntimeEnvironment({ ...goodRuntime, OTP_DELIVERY_MODE: 'test' }))).toBe(true);
    expect(hasErrors(checkRuntimeEnvironment({ ...goodRuntime, OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1' }))).toBe(true);
    expect(hasErrors(checkRuntimeEnvironment({ ...goodRuntime, TELEGRAM_BOT_WEBHOOK_SECRET: 'too_short' }))).toBe(true);
  });

  it('never repeats a secret value in a message', () => {
    const findings = checkEnvironment({
      ...good,
      IDENTITY_OTP_HMAC_SECRET_HEX: 'secretsecret',
      KAIDA_DB_PASSWORD: 'short',
      TELEGRAM_BOT_TOKEN: 'bad token secret_bot_val',
      TELEGRAM_BOT_WEBHOOK_SECRET: 'bad_webhook_secret_val',
    });
    for (const finding of findings) {
      expect(finding.message).not.toContain('secretsecret');
      expect(finding.message).not.toContain('short');
      expect(finding.message).not.toContain('secret_bot_val');
      expect(finding.message).not.toContain('bad_webhook_secret_val');
    }
  });

  it('forwards every runtime-required, P2, and P3 env var in ops/deployment/docker-compose.yml', () => {
    const compose = readFileSync(join(process.cwd(), 'ops', 'deployment', 'docker-compose.yml'), 'utf8');
    const blockMatch = /x-app-environment:\s*&app-environment\r?\n([\s\S]*?)\r?\n\r?\nservices:/.exec(compose);
    expect(blockMatch, 'x-app-environment block in docker-compose.yml').not.toBeNull();
    const block = blockMatch![1]!;
    const requiredKeys = [
      'DATABASE_URL',
      'IDENTITY_OTP_HMAC_SECRET_HEX',
      'IDENTITY_COOKIE_SECURE',
      'PHOTO_STORAGE_DIR',
      'PUBLIC_PHOTO_DIR',
      'OTP_DELIVERY_MODE',
      'AUTOCALL_API_TOKEN',
      'AUTOCALL_API_BASE_URL',
      'AUTOCALL_SMS_BRAND',
      'AUTOCALL_SMS_DAILY_CAP',
      'AUTOCALL_SMS_TOTAL_CAP',
      'AUTOCALL_SMS_TIMEOUT_MS',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_BOT_USERNAME',
      'TELEGRAM_BOT_WEBHOOK_SECRET',
      'TELEGRAM_API_BASE_URL',
      'PILOT_SELLER_ALLOWLIST_MODE',
      'PILOT_SELLER_PHONES',
      'NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME',
      'NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE',
      'IDENTITY_OTP_SOURCE_PROTECTION',
      'IDENTITY_OTP_SOURCE_INGRESS',
      'IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX',
      'IDENTITY_OTP_SOURCE_KEY_GENERATION',
      'SEARCH_EVENTS_ORIGIN',
      'BUYER_ACTION_EVENTS_ORIGIN',
      'PURGE_SCHEDULER_VERIFIED',
      'PUBLIC_RATE_LIMIT_MODE',
      'MODERATION_RETENTION_DAYS',
    ];
    for (const key of requiredKeys) {
      expect(block, `docker-compose.yml x-app-environment missing ${key}`).toMatch(new RegExp(`^\\s+${key}:`, 'm'));
    }
    expect(compose).toContain('otp-source-cleanup:');
    expect(compose).toContain('otp-source-maintenance.ts');
    expect(compose).toContain('max-size: "10m"');
    expect(compose).toContain('max-file: "3"');
  });
});

describe('P3 deployment preflight: source protection, rate limits, organic gate, and perimeter config', () => {
  const sourceSecret = 'b'.repeat(64);
  const protectedEnv = {
    ...good,
    IDENTITY_OTP_SOURCE_PROTECTION: 'trusted-proxy',
    IDENTITY_OTP_SOURCE_INGRESS: 'isolated-proxy',
    IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: sourceSecret,
    IDENTITY_OTP_SOURCE_KEY_GENERATION: 'pilot-2026-12',
    PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
  };
  const protectedRuntime = {
    ...goodRuntime,
    IDENTITY_OTP_SOURCE_PROTECTION: 'trusted-proxy',
    IDENTITY_OTP_SOURCE_INGRESS: 'isolated-proxy',
    IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: sourceSecret,
    IDENTITY_OTP_SOURCE_KEY_GENERATION: 'pilot-2026-12',
    PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
  };

  it('passes valid trusted-proxy OTP source protection and public rate-limit config', () => {
    const envFindings = checkEnvironment(protectedEnv);
    expect(hasErrors(envFindings)).toBe(false);
    expect(envFindings.some((f) => f.level === 'warn')).toBe(false);
    expect(envFindings.some((f) => f.level === 'info' && f.code === 'source-protection')).toBe(true);

    const runtimeFindings = checkRuntimeEnvironment(protectedRuntime);
    expect(hasErrors(runtimeFindings)).toBe(false);
    expect(runtimeFindings.some((f) => f.level === 'warn')).toBe(false);
  });

  it.each([
    ['invalid source protection mode', { ...good, IDENTITY_OTP_SOURCE_PROTECTION: 'direct' }, 'source-protection'],
    ['trusted-proxy without isolated-proxy ingress', { ...protectedEnv, IDENTITY_OTP_SOURCE_INGRESS: 'public' }, 'source-ingress'],
    ['trusted-proxy without source secret', { ...protectedEnv, IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: '' }, 'source-secret'],
    ['trusted-proxy with short source secret', { ...protectedEnv, IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: 'abcd' }, 'source-secret'],
    ['trusted-proxy reusing OTP secret as source secret', { ...protectedEnv, IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: good.IDENTITY_OTP_HMAC_SECRET_HEX.toUpperCase() }, 'source-secret-reuse'],
    ['trusted-proxy without key generation', { ...protectedEnv, IDENTITY_OTP_SOURCE_KEY_GENERATION: '' }, 'source-generation'],
    ['trusted-proxy with invalid key generation', { ...protectedEnv, IDENTITY_OTP_SOURCE_KEY_GENERATION: 'bad generation!' }, 'source-generation'],
    ['invalid PUBLIC_RATE_LIMIT_MODE', { ...good, PUBLIC_RATE_LIMIT_MODE: 'redis' }, 'public-rate-limit-mode'],
    ['PUBLIC_RATE_LIMIT_MODE=trusted-proxy without valid source secret', { ...good, PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy', IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: '' }, 'public-rate-limit-secret'],
    ['BUYER_ACTION_EVENTS_ORIGIN=organic without PURGE_SCHEDULER_VERIFIED', { ...good, BUYER_ACTION_EVENTS_ORIGIN: 'organic' }, 'organic'],
    ['SEARCH_EVENTS_ORIGIN=organic with PURGE_SCHEDULER_VERIFIED=no', { ...good, SEARCH_EVENTS_ORIGIN: 'organic', PURGE_SCHEDULER_VERIFIED: 'no' }, 'organic'],
    ['invalid MODERATION_RETENTION_DAYS below 30', { ...good, MODERATION_RETENTION_DAYS: '10' }, 'moderation-retention'],
    ['invalid MODERATION_RETENTION_DAYS non-numeric', { ...good, MODERATION_RETENTION_DAYS: 'abc' }, 'moderation-retention'],
  ])('refuses %s in both host and runtime preflight', (_label, env, code) => {
    const envFindings = checkEnvironment(env);
    expect(hasErrors(envFindings)).toBe(true);
    expect(envFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);

    const runtimeEnv = { ...goodRuntime, ...env };
    const runtimeFindings = checkRuntimeEnvironment(runtimeEnv);
    expect(hasErrors(runtimeFindings)).toBe(true);
    expect(runtimeFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
  });

  it('warns when PUBLIC_RATE_LIMIT_MODE=trusted-proxy while IDENTITY_OTP_SOURCE_PROTECTION is off', () => {
    const findings = checkEnvironment({
      ...good,
      PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
      IDENTITY_OTP_SOURCE_PROTECTION: 'off',
      IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: sourceSecret,
    });
    expect(hasErrors(findings)).toBe(false);
    expect(findings.some((f) => f.level === 'warn' && f.code === 'public-rate-limit-proxy')).toBe(true);
  });

  it('unlocks organic search and buyer-action events when PURGE_SCHEDULER_VERIFIED=yes', () => {
    const organicEnv = {
      ...good,
      SEARCH_EVENTS_ORIGIN: 'organic',
      BUYER_ACTION_EVENTS_ORIGIN: 'organic',
      PURGE_SCHEDULER_VERIFIED: 'yes',
    };
    const envFindings = checkEnvironment(organicEnv);
    expect(hasErrors(envFindings)).toBe(false);
    expect(envFindings.some((f) => f.level === 'info' && f.code === 'organic')).toBe(true);

    const runtimeFindings = checkRuntimeEnvironment({ ...goodRuntime, ...organicEnv });
    expect(hasErrors(runtimeFindings)).toBe(false);
    expect(runtimeFindings.some((f) => f.level === 'info' && f.code === 'organic')).toBe(true);
  });

  it('never leaks source HMAC secret in findings and contains no stale Test OTP wording in private-test messages', () => {
    const secretVal = 'bad_source_secret_val_999';
    const findings = checkEnvironment({
      ...protectedEnv,
      IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: secretVal,
      KAIDA_BIND_ADDRESS: '192.168.1.20',
      KAIDA_PRIVATE_TEST_ACK: 'yes',
    });
    for (const f of findings) {
      expect(f.message).not.toContain(secretVal);
      if (f.code === 'private-test') expect(f.message).not.toMatch(/test otp/i);
    }
    const denied = decideBindAddress('192.168.1.20', undefined);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).not.toMatch(/test otp/i);
  });

  it.each(['Caddyfile', 'Caddyfile.vps'])('ops/deployment/%s enforces trusted X-Kaida-Client-IP, strips spoofed headers, keeps perf-photos, and rotates logs 30d', (filename) => {
    const content = readFileSync(join(process.cwd(), 'ops', 'deployment', filename), 'utf8');
    // Preserves perf-photos read-only static serving
    expect(content).toContain('/srv/public-photos');
    expect(content).toContain('^/media/photos/([0-9a-f]{2})([0-9a-f]{6}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/(display|thumb)$');
    expect(content).toContain('header Content-Type image/webp');
    // Security headers + 16MB request body limit + 30-day log rotation
    expect(content).toContain('X-Content-Type-Options nosniff');
    expect(content).toContain('Referrer-Policy strict-origin-when-cross-origin');
    expect(content).toContain('X-Frame-Options DENY');
    expect(content).toContain('max_size 256KB');
    expect(content).toContain('max_size 16MB');
    expect(content).toContain('roll_keep_for 720h');
    expect(content).toContain('format filter');
    expect(content).toContain('request>remote_ip delete');
    expect(content).toContain('request>client_ip delete');
    // Every reverse_proxy app:3000 block sets X-Kaida-Client-IP and strips spoofed headers
    const proxyBlocks = [...content.matchAll(/reverse_proxy\s+app:3000\s*\{([\s\S]*?)\r?\n\t+\}/g)];
    expect(proxyBlocks.length).toBeGreaterThanOrEqual(2);
    for (const [, block] of proxyBlocks) {
      expect(block).toContain('header_up X-Kaida-Client-IP {http.request.remote.host}');
      expect(block).toContain('header_up -Forwarded');
      expect(block).toContain('header_up -X-Forwarded-For');
      expect(block).toContain('header_up -X-Real-IP');
    }
    if (filename === 'Caddyfile.vps') {
      expect(content).toContain('{$KAIDA_PUBLIC_DOMAIN}');
      expect(content).toMatch(/DNS-only/i);
      expect(content).toContain('Strict-Transport-Security');
    }
  });

  it('ops/deployment/docker-compose.vps.yml resets app host ports, mounts Caddyfile.vps (defaulting to ./Caddyfile.vps read-only), and enables otp-source-cleanup', () => {
    const vps = readFileSync(join(process.cwd(), 'ops', 'deployment', 'docker-compose.vps.yml'), 'utf8');
    expect(vps).toContain('ports: !reset []');
    expect(vps).toContain('- ${KAIDA_CADDYFILE_PATH:-./Caddyfile.vps}:/etc/caddy/Caddyfile:ro');
    expect(vps).toContain('otp-source-cleanup:');
    expect(vps).toContain('public_photos:/srv/public-photos:ro');
  });

  it('ships complete P3 schedules (systemd, cron, logrotate), rotate-backups.sh (14d default, LF), and runbook', () => {
    const root = process.cwd();
    const purgeService = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'systemd', 'kaida-purge-daily.service'), 'utf8');
    expect(purgeService).toContain('pnpm search-events:purge');
    expect(purgeService).toContain('pnpm buyer-action-events:purge');
    expect(purgeService).toContain('pnpm moderation:purge');
    expect(purgeService).toContain('pnpm offers:archive-purge');
    expect(purgeService).toContain('Environment="KAIDA_COMPOSE_FILES=-f ops/deployment/docker-compose.yml -f ops/deployment/docker-compose.vps.yml"');

    const purgeTimer = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'systemd', 'kaida-purge-daily.timer'), 'utf8');
    expect(purgeTimer).toContain('OnCalendar=*-*-* 03:15:00');
    expect(purgeTimer).toContain('Persistent=true');

    const backupService = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'systemd', 'kaida-backup-daily.service'), 'utf8');
    expect(backupService).toContain('rotate-backups.sh');

    for (const serviceContent of [purgeService, backupService]) {
      for (const match of serviceContent.matchAll(/^Environment=(.+)$/gm)) {
        const value = match[1]!.trim();
        if (value.includes(' ')) {
          expect(value, `systemd Environment= with spaces must be double-quoted: ${value}`).toMatch(/^"[^"]+"$/);
        }
      }
    }

    const backupTimer = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'systemd', 'kaida-backup-daily.timer'), 'utf8');
    expect(backupTimer).toContain('OnCalendar=*-*-* 04:00:00');
    expect(backupTimer).toContain('Persistent=true');

    const cron = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'cron', 'kaida-maintenance.cron'), 'utf8');
    expect(cron).toContain('pnpm search-events:purge');
    expect(cron).toContain('pnpm buyer-action-events:purge');
    expect(cron).toContain('pnpm moderation:purge');
    expect(cron).toContain('pnpm offers:archive-purge');
    expect(cron).toContain('set -a && . /etc/kaida/backup.env && set +a');
    expect(cron).toContain('rotate-backups.sh');

    const logrotate = readFileSync(join(root, 'ops', 'deployment', 'schedules', 'logrotate', 'kaida'), 'utf8');
    expect(logrotate).toContain('rotate 30');
    expect(logrotate).toContain('daily');
    expect(logrotate).toContain('compress');

    const rotateScript = readFileSync(join(root, 'ops', 'deployment', 'scripts', 'rotate-backups.sh'), 'utf8');
    expect(rotateScript).not.toContain('\r'); // must be LF for Linux bash
    expect(rotateScript).toContain('KAIDA_BACKUP_RETENTION_DAYS:-14');
    expect(rotateScript).toContain('^[1-9][0-9]*$');
    expect(rotateScript).toContain('/|/bin|');
    expect(rotateScript).toContain('pnpm backup:create');
    expect(rotateScript).toContain('manifest.json');

    const runbook = readFileSync(join(root, 'docs', 'ops', 'PILOT_PERIMETER_RETENTION.md'), 'utf8');
    expect(runbook).toContain('DNS-only');
    expect(runbook).toContain('docker-compose.vps.yml');
    expect(runbook).toContain('pnpm deploy:verify-retention');
    expect(runbook).toContain('PURGE_SCHEDULER_VERIFIED=yes');
    expect(runbook).toContain('otp-source:maintenance quarantine');
    expect(runbook).toContain('set -a && . /etc/kaida/backup.env && set +a');
  });
});

describe('PH2 deployment preflight: least-privilege runtime DB role and postgres restart policy', () => {
  it.each([
    ['missing KAIDA_APP_DB_USER', { ...good, KAIDA_APP_DB_USER: undefined }, 'missing'],
    ['missing KAIDA_APP_DB_PASSWORD', { ...good, KAIDA_APP_DB_PASSWORD: undefined }, 'missing'],
    ['invalid KAIDA_APP_DB_USER format', { ...good, KAIDA_APP_DB_USER: 'kaida-app' }, 'app-db-user'],
    ['postgres as KAIDA_APP_DB_USER', { ...good, KAIDA_APP_DB_USER: 'postgres' }, 'app-db-user'],
    ['development user kaida as KAIDA_APP_DB_USER', { ...good, KAIDA_APP_DB_USER: 'kaida' }, 'app-db-user'],
    ['KAIDA_APP_DB_USER equal to KAIDA_DB_USER', { ...good, KAIDA_APP_DB_USER: good.KAIDA_DB_USER }, 'app-db-role-separation'],
    ['short KAIDA_APP_DB_PASSWORD', { ...good, KAIDA_APP_DB_PASSWORD: 'CHANGE_ME' }, 'app-db-password'],
    ['KAIDA_APP_DB_PASSWORD equal to KAIDA_DB_PASSWORD', { ...good, KAIDA_APP_DB_PASSWORD: good.KAIDA_DB_PASSWORD }, 'app-db-password-reuse'],
  ])('refuses %s in host and tools runtime preflight', (_label, env, code) => {
    const hostFindings = checkEnvironment(env);
    expect(hasErrors(hostFindings)).toBe(true);
    expect(hostFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);

    const runtimeFindings = checkRuntimeEnvironment({ ...goodRuntime, ...env });
    expect(hasErrors(runtimeFindings)).toBe(true);
    expect(runtimeFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
  });

  it('refuses postgres or migrator credentials in runtime DATABASE_URL and never echoes app DB password', () => {
    const pgSuperFindings = checkRuntimeEnvironment({
      ...goodRuntime,
      DATABASE_URL: 'postgresql://postgres:Ap92Lm4Qx7Vn3Rt8Kb5w@postgres:5432/kaida_deploy',
    });
    expect(pgSuperFindings.some((f) => f.level === 'error' && f.code === 'app-db-user')).toBe(true);

    const reusedMigratorFindings = checkRuntimeEnvironment({
      ...goodRuntime,
      DATABASE_URL: 'postgresql://kaida_deploy:Ap92Lm4Qx7Vn3Rt8Kb5w@postgres:5432/kaida_deploy',
      MIGRATOR_DATABASE_URL: 'postgresql://kaida_deploy:Zx81Qw2Lm9Pr4Tn7Vb3k@postgres:5432/kaida_deploy',
      KAIDA_APP_DB_USER: 'kaida_app',
      KAIDA_APP_DB_PASSWORD: 'Ap92Lm4Qx7Vn3Rt8Kb5w',
    });
    expect(reusedMigratorFindings.some((f) => f.level === 'error' && f.code === 'app-db-role-separation')).toBe(true);

    const badPass = 'bad_app_secret_777';
    const secretFindings = checkEnvironment({ ...good, KAIDA_APP_DB_PASSWORD: badPass });
    for (const finding of secretFindings) {
      expect(finding.message).not.toContain(badPass);
    }
  });

  it('wires KAIDA_APP_DB_USER for app/otp-source-cleanup, keeps KAIDA_DB_PASSWORD out of x-app-environment, and sets restart: unless-stopped on postgres', () => {
    const root = process.cwd();
    const compose = readFileSync(join(root, 'ops', 'deployment', 'docker-compose.yml'), 'utf8');
    const appEnvMatch = /x-app-environment:\s*&app-environment\r?\n([\s\S]*?)\r?\n\r?\nservices:/.exec(compose);
    expect(appEnvMatch).not.toBeNull();
    const appEnvBlock = appEnvMatch![1]!;
    expect(appEnvBlock).toContain('DATABASE_URL: postgresql://${KAIDA_APP_DB_USER}:${KAIDA_APP_DB_PASSWORD}@postgres:5432/${KAIDA_DB_NAME}');
    expect(appEnvBlock).not.toContain('KAIDA_DB_PASSWORD');
    expect(appEnvBlock).not.toContain('KAIDA_DB_USER');

    const postgresBlockMatch = /  postgres:\r?\n([\s\S]*?)\r?\n  # One-off commands/.exec(compose);
    expect(postgresBlockMatch).not.toBeNull();
    expect(postgresBlockMatch![1]).toContain('restart: unless-stopped');

    expect(compose).toContain('MIGRATOR_DATABASE_URL: postgresql://${KAIDA_DB_USER}:${KAIDA_DB_PASSWORD}@postgres:5432/${KAIDA_DB_NAME}');

    const template = readFileSync(join(root, 'ops', 'deployment', 'env.template'), 'utf8');
    expect(template).toContain('KAIDA_APP_DB_USER=kaida_app');
    expect(template).toContain('KAIDA_APP_DB_PASSWORD=');

    const upScript = readFileSync(join(root, 'ops', 'deployment', 'up.ts'), 'utf8');
    expect(upScript).toContain("'db:provision-app-role'");
  });
});

describe('PH3 deployment preflight: public-domain fail-closed rules, BUYER_REPORTS_LOCAL_TESTING, and Web Push VAPID', () => {
  const sourceSecret = 'c'.repeat(64);
  const vapidPublic = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
  const vapidPrivate = 'UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls';

  const pilotDomainEnv = {
    ...good,
    KAIDA_PUBLIC_DOMAIN: 'pilot.kaida.kz',
    IDENTITY_OTP_SOURCE_PROTECTION: 'trusted-proxy',
    IDENTITY_OTP_SOURCE_INGRESS: 'isolated-proxy',
    IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX: sourceSecret,
    IDENTITY_OTP_SOURCE_KEY_GENERATION: 'pilot-2026-12',
    PUBLIC_RATE_LIMIT_MODE: 'trusted-proxy',
    BUYER_REPORTS_LOCAL_TESTING: '1',
    WEB_PUSH_VAPID_PUBLIC_KEY: vapidPublic,
    WEB_PUSH_VAPID_PRIVATE_KEY: vapidPrivate,
    WEB_PUSH_SUBJECT: 'mailto:propenza@gmail.com',
  };

  it('passes a complete public-domain pilot configuration while keeping local R3 without KAIDA_PUBLIC_DOMAIN valid', () => {
    const hostFindings = checkEnvironment(pilotDomainEnv);
    expect(hasErrors(hostFindings)).toBe(false);

    const runtimeFindings = checkRuntimeEnvironment({ ...goodRuntime, ...pilotDomainEnv });
    expect(hasErrors(runtimeFindings)).toBe(false);

    // Local R3 without KAIDA_PUBLIC_DOMAIN remains valid with off and empty VAPID keys.
    expect(hasErrors(checkEnvironment(good))).toBe(false);
    expect(hasErrors(checkRuntimeEnvironment(goodRuntime))).toBe(false);
  });

  it.each([
    ['URL scheme in KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, KAIDA_PUBLIC_DOMAIN: 'https://pilot.kaida.kz' }, 'public-domain'],
    ['path in KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, KAIDA_PUBLIC_DOMAIN: 'pilot.kaida.kz/app' }, 'public-domain'],
    ['localhost as KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, KAIDA_PUBLIC_DOMAIN: 'localhost' }, 'public-domain'],
    ['raw IPv4 as KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, KAIDA_PUBLIC_DOMAIN: '203.0.113.10' }, 'public-domain'],
    ['OTP source protection off on KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, IDENTITY_OTP_SOURCE_PROTECTION: 'off' }, 'public-domain-source-protection'],
    ['public rate limit off on KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, PUBLIC_RATE_LIMIT_MODE: 'off' }, 'public-domain-rate-limit'],
    ['buyer reports disabled on KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, BUYER_REPORTS_LOCAL_TESTING: '0' }, 'public-domain-buyer-reports'],
    ['buyer reports unset on KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, BUYER_REPORTS_LOCAL_TESTING: '' }, 'public-domain-buyer-reports'],
    ['invalid BUYER_REPORTS_LOCAL_TESTING value', { ...good, BUYER_REPORTS_LOCAL_TESTING: 'yes' }, 'buyer-reports-flag'],
    ['missing VAPID keys on KAIDA_PUBLIC_DOMAIN', { ...pilotDomainEnv, WEB_PUSH_VAPID_PUBLIC_KEY: '', WEB_PUSH_VAPID_PRIVATE_KEY: '', WEB_PUSH_SUBJECT: '' }, 'public-domain-web-push'],
    ['partial VAPID keys even without KAIDA_PUBLIC_DOMAIN', { ...good, WEB_PUSH_VAPID_PUBLIC_KEY: vapidPublic }, 'web-push-config'],
    ['invalid WEB_PUSH_SUBJECT scheme', { ...pilotDomainEnv, WEB_PUSH_SUBJECT: 'ops@kaida.kz' }, 'web-push-subject'],
  ])('refuses %s in both host and runtime preflight and never echoes VAPID private key', (_label, env, code) => {
    const badPrivate = 'secret_vapid_priv_key_999';
    const testedEnv = code.startsWith('web-push') ? { ...env, WEB_PUSH_VAPID_PRIVATE_KEY: badPrivate } : env;

    const hostFindings = checkEnvironment(testedEnv);
    expect(hasErrors(hostFindings)).toBe(true);
    expect(hostFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
    for (const f of hostFindings) {
      expect(f.message).not.toContain(badPrivate);
    }

    const runtimeFindings = checkRuntimeEnvironment({ ...goodRuntime, ...testedEnv });
    expect(hasErrors(runtimeFindings)).toBe(true);
    expect(runtimeFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
    for (const f of runtimeFindings) {
      expect(f.message).not.toContain(badPrivate);
    }
  });

  it('forwards BUYER_REPORTS_LOCAL_TESTING in x-app-environment, forwards KAIDA_PUBLIC_DOMAIN to tools, and sets pilot defaults in env.template', () => {
    const root = process.cwd();
    const compose = readFileSync(join(root, 'ops', 'deployment', 'docker-compose.yml'), 'utf8');
    const appEnvMatch = /x-app-environment:\s*&app-environment\r?\n([\s\S]*?)\r?\n\r?\nservices:/.exec(compose);
    expect(appEnvMatch).not.toBeNull();
    expect(appEnvMatch![1]).toContain('BUYER_REPORTS_LOCAL_TESTING: ${BUYER_REPORTS_LOCAL_TESTING:-0}');

    const toolsBlockMatch = /  tools:\r?\n([\s\S]*?)\r?\n  # Continuous OTP source cleanup/.exec(compose);
    expect(toolsBlockMatch).not.toBeNull();
    expect(toolsBlockMatch![1]).toContain('KAIDA_PUBLIC_DOMAIN: ${KAIDA_PUBLIC_DOMAIN:-}');

    const template = readFileSync(join(root, 'ops', 'deployment', 'env.template'), 'utf8');
    expect(template).toContain('BUYER_REPORTS_LOCAL_TESTING=1');
    expect(template).toContain('IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy');
    expect(template).toContain('PUBLIC_RATE_LIMIT_MODE=trusted-proxy');

    const runbook = readFileSync(join(root, 'docs', 'ops', 'PILOT_PERIMETER_RETENTION.md'), 'utf8');
    expect(runbook).toContain('pnpm push:generate-vapid');
    expect(runbook).toContain('pnpm db:import:addresses');
    expect(runbook).toContain('pnpm telegram:webhook:set');
  });
});

describe('AutoCall.kz SMS OTP deployment preflight (sms and sms_telegram modes)', () => {
  const smsOnlyEnv = {
    ...good,
    OTP_DELIVERY_MODE: 'sms',
    AUTOCALL_API_TOKEN: 'ac_prod_token_0123456789abcdef',
    AUTOCALL_SMS_DAILY_CAP: '10',
    AUTOCALL_SMS_TOTAL_CAP: '60',
    AUTOCALL_SMS_TIMEOUT_MS: '8000',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_BOT_USERNAME: '',
    TELEGRAM_BOT_WEBHOOK_SECRET: '',
  };

  const smsTelegramEnv = {
    ...good,
    OTP_DELIVERY_MODE: 'sms_telegram',
    AUTOCALL_API_TOKEN: 'ac_prod_token_0123456789abcdef',
    AUTOCALL_SMS_BRAND: 'ASTAP',
    AUTOCALL_SMS_DAILY_CAP: '10',
    AUTOCALL_SMS_TOTAL_CAP: '60',
    AUTOCALL_SMS_TIMEOUT_MS: '8000',
  };

  it('passes valid sms and sms_telegram configurations in both host and runtime preflight', () => {
    const smsHost = checkEnvironment(smsOnlyEnv);
    expect(hasErrors(smsHost)).toBe(false);
    expect(smsHost.some((f) => f.level === 'info' && f.message === SMS_AUTH_NOTICE)).toBe(true);

    const smsRuntime = checkRuntimeEnvironment({ ...goodRuntime, ...smsOnlyEnv });
    expect(hasErrors(smsRuntime)).toBe(false);

    const dualHost = checkEnvironment(smsTelegramEnv);
    expect(hasErrors(dualHost)).toBe(false);
    expect(dualHost.some((f) => f.level === 'info' && f.message === SMS_TELEGRAM_AUTH_NOTICE)).toBe(true);

    const dualRuntime = checkRuntimeEnvironment({ ...goodRuntime, ...smsTelegramEnv });
    expect(hasErrors(dualRuntime)).toBe(false);
    expect(dualRuntime.some((f) => f.level === 'info' && f.message === SMS_TELEGRAM_AUTH_NOTICE)).toBe(true);
  });

  it.each([
    ['missing AUTOCALL_API_TOKEN', { ...smsOnlyEnv, AUTOCALL_API_TOKEN: '' }, 'autocall-sms-otp'],
    ['short AUTOCALL_API_TOKEN', { ...smsOnlyEnv, AUTOCALL_API_TOKEN: 'short_token' }, 'autocall-sms-otp'],
    ['non-HTTPS AutoCall URL', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'http://autocall.kz/api/v1' }, 'autocall-sms-otp'],
    ['non-autocall HTTPS host', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'https://evil.example/api/v1' }, 'autocall-sms-otp'],
    ['non-default port on autocall.kz', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'https://autocall.kz:8443/api/v1' }, 'autocall-sms-otp'],
    ['wrong path on autocall.kz', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'https://autocall.kz/api/v2' }, 'autocall-sms-otp'],
    ['loopback mock URL in deployment', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1' }, 'autocall-sms-otp'],
    ['loopback mock URL even with AUTOCALL_ALLOW_LOOPBACK_MOCK=1', { ...smsOnlyEnv, AUTOCALL_API_BASE_URL: 'http://127.0.0.1:3197/api/v1', AUTOCALL_ALLOW_LOOPBACK_MOCK: '1' }, 'autocall-loopback-override'],
    ['invalid AUTOCALL_SMS_DAILY_CAP', { ...smsOnlyEnv, AUTOCALL_SMS_DAILY_CAP: '0' }, 'autocall-sms-otp'],
    ['oversized AUTOCALL_SMS_DAILY_CAP', { ...smsOnlyEnv, AUTOCALL_SMS_DAILY_CAP: '999' }, 'autocall-sms-otp'],
    ['invalid AUTOCALL_SMS_TOTAL_CAP', { ...smsOnlyEnv, AUTOCALL_SMS_TOTAL_CAP: '0' }, 'autocall-sms-otp'],
    ['oversized AUTOCALL_SMS_TOTAL_CAP', { ...smsOnlyEnv, AUTOCALL_SMS_TOTAL_CAP: '5001' }, 'autocall-sms-otp'],
    ['AUTOCALL_SMS_TOTAL_CAP smaller than AUTOCALL_SMS_DAILY_CAP', { ...smsOnlyEnv, AUTOCALL_SMS_DAILY_CAP: '20', AUTOCALL_SMS_TOTAL_CAP: '10' }, 'autocall-sms-otp'],
    ['invalid AUTOCALL_SMS_TIMEOUT_MS', { ...smsOnlyEnv, AUTOCALL_SMS_TIMEOUT_MS: '500' }, 'autocall-sms-otp'],
    ['oversized AUTOCALL_SMS_BRAND', { ...smsOnlyEnv, AUTOCALL_SMS_BRAND: 'B'.repeat(31) }, 'autocall-sms-otp'],
    ['sms_telegram missing Telegram bot token', { ...smsTelegramEnv, TELEGRAM_BOT_TOKEN: '' }, 'telegram-otp'],
  ])('refuses %s and never leaks AUTOCALL_API_TOKEN in preflight messages', (_label, env, code) => {
    const leaked = 'secret_ac_999';
    const tested = code === 'autocall-sms-otp' && env.AUTOCALL_API_TOKEN === 'short_token'
      ? { ...env, AUTOCALL_API_TOKEN: leaked }
      : env;
    const hostFindings = checkEnvironment(tested);
    expect(hasErrors(hostFindings)).toBe(true);
    expect(hostFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
    for (const f of hostFindings) {
      expect(f.message).not.toContain(leaked);
    }

    const runtimeFindings = checkRuntimeEnvironment({ ...goodRuntime, ...tested });
    expect(hasErrors(runtimeFindings)).toBe(true);
    expect(runtimeFindings.some((f) => f.level === 'error' && f.code === code)).toBe(true);
  });
});


