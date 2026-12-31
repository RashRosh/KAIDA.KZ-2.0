import { publicPhotoDirectoryOverlaps } from '../../src/modules/media/config/public-photos.config';
import {
  validateAutoCallSmsConfig,
  validateTelegramBotConfig,
} from '../../src/modules/identity/delivery/otp-delivery.config';

// R3 + P2 + P3: pure rules of the deployment preflight. No I/O, no secrets in any message.
// Used by `pnpm deploy:up` (host, offline rules) and `pnpm deploy:preflight` (tools container, adds the online checks).

export type Finding = { level: 'error' | 'warn' | 'info'; code: string; message: string };
export type Environment = Readonly<Record<string, string | undefined>>;

export const TELEGRAM_AUTH_NOTICE =
  'Telegram Bot OTP delivery is configured; test OTP delivery is disabled fail-closed.';
export const SMS_AUTH_NOTICE =
  'AutoCall.kz SMS OTP delivery is configured; test OTP delivery is disabled fail-closed.';
export const SMS_TELEGRAM_AUTH_NOTICE =
  'AutoCall.kz SMS OTP (primary) with explicit Telegram reserve is configured; test OTP delivery is disabled fail-closed.';

const HEX_64 = /^[0-9a-fA-F]{64}$/;
const SOURCE_GENERATION = /^[a-zA-Z0-9_-]{1,64}$/;

function checkOtpDeliveryProductionConfig(
  env: Environment,
  add: (level: Finding['level'], code: string, message: string) => void,
): void {
  const rawMode = (env.OTP_DELIVERY_MODE ?? '').trim().toLowerCase();
  const effectiveMode = rawMode === '' ? 'telegram' : rawMode;
  const allowLocalTest = (env.OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD ?? '').trim();
  if (allowLocalTest !== '' && allowLocalTest !== '0') {
    add('error', 'otp-test-override', 'OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD must not be set in deployment.');
  }
  const allowAutoCallLoopback = (env.AUTOCALL_ALLOW_LOOPBACK_MOCK ?? '').trim();
  if (allowAutoCallLoopback !== '' && allowAutoCallLoopback !== '0') {
    add('error', 'autocall-loopback-override', 'AUTOCALL_ALLOW_LOOPBACK_MOCK must not be set in deployment.');
  }

  if (effectiveMode !== 'telegram' && effectiveMode !== 'sms' && effectiveMode !== 'sms_telegram') {
    add('error', 'otp-delivery-mode', 'OTP_DELIVERY_MODE must be telegram, sms, or sms_telegram in deployment (test OTP is forbidden).');
    return;
  }

  if (effectiveMode === 'telegram') {
    const telegram = validateTelegramBotConfig(env);
    if (!telegram.ok) {
      add('error', 'telegram-otp', telegram.reason);
    } else {
      add('info', 'telegram-otp', TELEGRAM_AUTH_NOTICE);
    }
    return;
  }

  const sms = validateAutoCallSmsConfig(env, { forbidLoopbackMock: true });
  if (!sms.ok) {
    add('error', 'autocall-sms-otp', sms.reason);
  }

  if (effectiveMode === 'sms') {
    if (sms.ok) {
      add('info', 'autocall-sms-otp', SMS_AUTH_NOTICE);
    }
    const anyTelegramConfigured = Boolean(
      (env.TELEGRAM_BOT_TOKEN ?? '').trim()
      || (env.TELEGRAM_BOT_USERNAME ?? '').trim()
      || (env.TELEGRAM_BOT_WEBHOOK_SECRET ?? '').trim(),
    );
    if (anyTelegramConfigured) {
      const telegram = validateTelegramBotConfig(env);
      if (telegram.ok) {
        add('info', 'telegram-contact-bot', 'Telegram bot credentials are valid for Seller Telegram contact linking.');
      } else {
        add('warn', 'telegram-bot-partial', `Partial Telegram bot config detected (Seller Telegram contact linking will stay disabled): ${telegram.reason}`);
      }
    }
    return;
  }

  // effectiveMode === 'sms_telegram'
  const telegram = validateTelegramBotConfig(env);
  if (!telegram.ok) {
    add('error', 'telegram-otp', telegram.reason);
  }
  if (sms.ok && telegram.ok) {
    add('info', 'autocall-sms-otp', SMS_TELEGRAM_AUTH_NOTICE);
  }
}

function checkPerimeterAndRetentionConfig(
  env: Environment,
  add: (level: Finding['level'], code: string, message: string) => void,
): void {
  // 1. OTP source protection (`off` | `trusted-proxy`)
  const sourceMode = (env.IDENTITY_OTP_SOURCE_PROTECTION ?? 'off').trim();
  const otpSecret = (env.IDENTITY_OTP_HMAC_SECRET_HEX ?? '').trim();
  const sourceSecret = (env.IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX ?? '').trim();
  if (sourceMode !== '' && sourceMode !== 'off' && sourceMode !== 'trusted-proxy') {
    add('error', 'source-protection', 'IDENTITY_OTP_SOURCE_PROTECTION must be off or trusted-proxy.');
  } else if (sourceMode === 'trusted-proxy') {
    if ((env.IDENTITY_OTP_SOURCE_INGRESS ?? '').trim() !== 'isolated-proxy') {
      add('error', 'source-ingress', 'IDENTITY_OTP_SOURCE_INGRESS must be isolated-proxy when IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy.');
    }
    if (!HEX_64.test(sourceSecret)) {
      add('error', 'source-secret', 'IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX must be 64 hexadecimal characters when IDENTITY_OTP_SOURCE_PROTECTION=trusted-proxy.');
    } else if (otpSecret !== '' && sourceSecret.toLowerCase() === otpSecret.toLowerCase()) {
      add('error', 'source-secret-reuse', 'IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX must differ from IDENTITY_OTP_HMAC_SECRET_HEX.');
    }
    if (!SOURCE_GENERATION.test((env.IDENTITY_OTP_SOURCE_KEY_GENERATION ?? '').trim())) {
      add('error', 'source-generation', 'IDENTITY_OTP_SOURCE_KEY_GENERATION must be 1..64 ASCII letters, digits, underscores, or hyphens.');
    }
    if (
      (env.IDENTITY_OTP_SOURCE_INGRESS ?? '').trim() === 'isolated-proxy'
      && HEX_64.test(sourceSecret)
      && (otpSecret === '' || sourceSecret.toLowerCase() !== otpSecret.toLowerCase())
      && SOURCE_GENERATION.test((env.IDENTITY_OTP_SOURCE_KEY_GENERATION ?? '').trim())
    ) {
      add('info', 'source-protection', 'OTP source protection is configured in trusted-proxy mode (isolated-proxy).');
    }
  }

  // 2. Public POST rate limiter (`off` | `trusted-proxy`)
  const rateLimitMode = (env.PUBLIC_RATE_LIMIT_MODE ?? 'off').trim();
  if (rateLimitMode !== '' && rateLimitMode !== 'off' && rateLimitMode !== 'trusted-proxy') {
    add('error', 'public-rate-limit-mode', 'PUBLIC_RATE_LIMIT_MODE must be off or trusted-proxy.');
  } else if (rateLimitMode === 'trusted-proxy') {
    if (!HEX_64.test(sourceSecret)) {
      add('error', 'public-rate-limit-secret', 'PUBLIC_RATE_LIMIT_MODE=trusted-proxy requires a valid 64-hex IDENTITY_OTP_SOURCE_HMAC_SECRET_HEX.');
    }
    if (sourceMode !== 'trusted-proxy') {
      add('warn', 'public-rate-limit-proxy', 'PUBLIC_RATE_LIMIT_MODE=trusted-proxy is active while IDENTITY_OTP_SOURCE_PROTECTION is not trusted-proxy.');
    }
  }

  // 3. Organic analytics events gate (O-D0-ORG)
  const searchOrganic = env.SEARCH_EVENTS_ORIGIN === 'organic';
  const buyerActionOrganic = env.BUYER_ACTION_EVENTS_ORIGIN === 'organic';
  if (searchOrganic || buyerActionOrganic) {
    if ((env.PURGE_SCHEDULER_VERIFIED ?? '').trim() !== 'yes') {
      const vars = [
        ...(searchOrganic ? ['SEARCH_EVENTS_ORIGIN=organic'] : []),
        ...(buyerActionOrganic ? ['BUYER_ACTION_EVENTS_ORIGIN=organic'] : []),
      ].join(' and ');
      add('error', 'organic', `${vars} is blocked fail-closed until the daily purge schedule is installed, verified, and PURGE_SCHEDULER_VERIFIED=yes is set (O-D0-ORG).`);
    } else {
      add('info', 'organic', 'Organic analytics recording is enabled with PURGE_SCHEDULER_VERIFIED=yes.');
    }
  }

  // 4. Moderation retention period (30..3650 days, default 365)
  const rawRetention = (env.MODERATION_RETENTION_DAYS ?? '').trim();
  if (rawRetention !== '') {
    const parsed = Number(rawRetention);
    if (!/^\d+$/.test(rawRetention) || !Number.isInteger(parsed) || parsed < 30 || parsed > 3650) {
      add('error', 'moderation-retention', 'MODERATION_RETENTION_DAYS must be an integer between 30 and 3650.');
    }
  }

  // 5. Buyer reports & visit outcomes flag (`''` | `'0'` | `'1'`)
  const rawReports = (env.BUYER_REPORTS_LOCAL_TESTING ?? '').trim();
  if (rawReports !== '' && rawReports !== '0' && rawReports !== '1') {
    add('error', 'buyer-reports-flag', 'BUYER_REPORTS_LOCAL_TESTING must be 0 or 1.');
  }

  // 6. Web Push VAPID keys (all three or none; subject must be mailto: or https://)
  const vapidPublic = (env.WEB_PUSH_VAPID_PUBLIC_KEY ?? '').trim();
  const vapidPrivate = (env.WEB_PUSH_VAPID_PRIVATE_KEY ?? '').trim();
  const vapidSubject = (env.WEB_PUSH_SUBJECT ?? '').trim();
  const vapidCount = Number(Boolean(vapidPublic)) + Number(Boolean(vapidPrivate)) + Number(Boolean(vapidSubject));
  if (vapidCount > 0 && vapidCount < 3) {
    add('error', 'web-push-config', 'WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY, and WEB_PUSH_SUBJECT must all be set together or all left empty.');
  } else if (vapidCount === 3) {
    if (!/^[A-Za-z0-9_-]{40,200}$/.test(vapidPublic) || !/^[A-Za-z0-9_-]{20,120}$/.test(vapidPrivate)) {
      add('error', 'web-push-config', 'WEB_PUSH_VAPID_PUBLIC_KEY and WEB_PUSH_VAPID_PRIVATE_KEY must be base64url strings.');
    }
    if (!isValidWebPushSubject(vapidSubject)) {
      add('error', 'web-push-subject', 'WEB_PUSH_SUBJECT must be a mailto: address or an https:// URL.');
    }
  }

  // 7. Public domain fail-closed rules (`KAIDA_PUBLIC_DOMAIN` active on production VPS)
  const publicDomain = (env.KAIDA_PUBLIC_DOMAIN ?? '').trim();
  if (publicDomain !== '') {
    if (!isValidPublicDomain(publicDomain)) {
      add('error', 'public-domain', 'KAIDA_PUBLIC_DOMAIN must be a valid public DNS domain name (no scheme, path, port, localhost, or raw IP address).');
    }
    if (sourceMode !== 'trusted-proxy') {
      add('error', 'public-domain-source-protection', 'IDENTITY_OTP_SOURCE_PROTECTION must be trusted-proxy when KAIDA_PUBLIC_DOMAIN is set.');
    }
    if (rateLimitMode !== 'trusted-proxy') {
      add('error', 'public-domain-rate-limit', 'PUBLIC_RATE_LIMIT_MODE must be trusted-proxy when KAIDA_PUBLIC_DOMAIN is set.');
    }
    if (rawReports !== '1') {
      add('error', 'public-domain-buyer-reports', 'BUYER_REPORTS_LOCAL_TESTING must be 1 when KAIDA_PUBLIC_DOMAIN is set so visit outcomes, buyer reports, and seller ratings are active.');
    }
    if (vapidCount < 3) {
      add('error', 'public-domain-web-push', 'WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY, and WEB_PUSH_SUBJECT are required when KAIDA_PUBLIC_DOMAIN is set.');
    }
  }
}

function isValidWebPushSubject(subject: string): boolean {
  if (subject.startsWith('mailto:')) {
    return /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject);
  }
  try {
    const url = new URL(subject);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isValidPublicDomain(domain: string): boolean {
  if (domain.length < 4 || domain.length > 253) return false;
  if (domain !== domain.toLowerCase() || /[^a-z0-9.-]/.test(domain)) return false;
  if (ipv4(domain)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1]!;
  if (!/^[a-z]{2,63}$/.test(tld) || tld === 'localhost' || tld === 'local' || tld === 'internal') return false;
  return labels.every(
    (label) => label.length >= 1 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

const DEVELOPMENT_DATABASES = ['kaida', 'kaida_test'];

// Published ports are loopback by default. A private-network address is accepted only with an explicit acknowledgement
// (private testing). Everything else - 0.0.0.0, ::, public addresses, host names, IPv6 - is refused without exception.
export type BindDecision = { ok: true; mode: 'loopback' | 'private-test' } | { ok: false; reason: string };

function ipv4(value: string): number[] | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return undefined;
  const parts = match.slice(1);
  if (parts.some((part) => Number(part) > 255 || (part.length > 1 && part.startsWith('0')))) return undefined;
  return parts.map(Number);
}

export function decideBindAddress(address: string | undefined, acknowledgement: string | undefined): BindDecision {
  const value = (address ?? '').trim();
  if (value === '') return { ok: true, mode: 'loopback' };
  const octets = ipv4(value);
  if (!octets) return { ok: false, reason: 'KAIDA_BIND_ADDRESS must be an IPv4 address (host names, IPv6 and wildcards are refused).' };
  const [a, b] = octets;
  if (a === 127) return { ok: true, mode: 'loopback' };
  if (a === 0) return { ok: false, reason: 'KAIDA_BIND_ADDRESS 0.0.0.0 would publish the stack on every interface and is refused.' };
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  if (!isPrivate) return { ok: false, reason: 'KAIDA_BIND_ADDRESS is not a loopback or private-network address and is refused.' };
  if (acknowledgement !== 'yes') {
    return { ok: false, reason: 'A private-network address needs KAIDA_PRIVATE_TEST_ACK=yes (private network testing only; production VPS must use Caddy on 80/443 with no app host port).' };
  }
  return { ok: true, mode: 'private-test' };
}

export function checkEnvironment(env: Environment): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], code: string, message: string) => findings.push({ level, code, message });

  for (const name of [
    'KAIDA_DB_USER',
    'KAIDA_DB_PASSWORD',
    'KAIDA_APP_DB_USER',
    'KAIDA_APP_DB_PASSWORD',
    'KAIDA_DB_NAME',
    'IDENTITY_OTP_HMAC_SECRET_HEX',
  ]) {
    if (!env[name]) add('error', 'missing', `${name} is required.`);
  }
  const secret = env.IDENTITY_OTP_HMAC_SECRET_HEX;
  if (secret && !HEX_64.test(secret)) add('error', 'secret-format', 'IDENTITY_OTP_HMAC_SECRET_HEX must be 64 hexadecimal characters.');
  const password = env.KAIDA_DB_PASSWORD;
  if (password && !/^[A-Za-z0-9]{16,}$/.test(password)) add('error', 'db-password', 'KAIDA_DB_PASSWORD must be at least 16 letters or digits (it is used inside a connection URL).');
  const database = env.KAIDA_DB_NAME;
  if (database && DEVELOPMENT_DATABASES.includes(database)) add('error', 'db-name', `KAIDA_DB_NAME must not be a development database (${DEVELOPMENT_DATABASES.join(', ')}).`);
  if (database && !/^[a-z][a-z0-9_]{2,62}$/.test(database)) add('error', 'db-name-format', 'KAIDA_DB_NAME must be lowercase letters, digits and underscores.');
  if (env.IDENTITY_COOKIE_SECURE !== 'true') add('error', 'cookie-secure', 'IDENTITY_COOKIE_SECURE must be true (the stack is served over HTTPS).');
  if (env.KAIDA_DB_USER && !/^[a-z][a-z0-9_]{2,62}$/.test(env.KAIDA_DB_USER)) add('error', 'db-user', 'KAIDA_DB_USER must be lowercase letters, digits and underscores.');

  const appUser = env.KAIDA_APP_DB_USER;
  if (appUser) {
    if (!/^[a-z][a-z0-9_]{2,62}$/.test(appUser) || appUser === 'postgres' || DEVELOPMENT_DATABASES.includes(appUser)) {
      add('error', 'app-db-user', 'KAIDA_APP_DB_USER must be 3..63 lowercase letters, digits and underscores, and must not be postgres or a development role.');
    } else if (env.KAIDA_DB_USER && appUser === env.KAIDA_DB_USER) {
      add('error', 'app-db-role-separation', 'KAIDA_APP_DB_USER must differ from KAIDA_DB_USER (the application must not run as the schema owner or superuser).');
    }
  }
  const appPassword = env.KAIDA_APP_DB_PASSWORD;
  if (appPassword) {
    if (!/^[A-Za-z0-9]{16,}$/.test(appPassword)) {
      add('error', 'app-db-password', 'KAIDA_APP_DB_PASSWORD must be at least 16 letters or digits (it is used inside a connection URL).');
    } else if (password && appPassword === password) {
      add('error', 'app-db-password-reuse', 'KAIDA_APP_DB_PASSWORD must differ from KAIDA_DB_PASSWORD.');
    }
  }

  for (const name of ['KAIDA_APP_PORT', 'KAIDA_TLS_PORT']) {
    const port = env[name];
    if (port && (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535 || [3000, 3100, 3101, 5432].includes(Number(port)))) {
      add('error', 'port', `${name} must be an unprivileged port, outside the protected development ports.`);
    }
  }

  const bind = decideBindAddress(env.KAIDA_BIND_ADDRESS, env.KAIDA_PRIVATE_TEST_ACK);
  if (!bind.ok) add('error', 'bind-address', bind.reason);
  else if (bind.mode === 'private-test') add('warn', 'private-test', 'Published on a private-network address: private network testing only (do not expose app port directly on a public VPS).');

  checkOtpDeliveryProductionConfig(env, add);
  checkPerimeterAndRetentionConfig(env, add);
  return findings;
}

export function hasErrors(findings: readonly Finding[]): boolean {
  return findings.some((finding) => finding.level === 'error');
}

export function formatFinding(finding: Finding): string {
  return `${finding.level.toUpperCase().padEnd(5)} ${finding.code}: ${finding.message}`;
}

// Rules over the variables the application container itself sees (the tools container runs the online preflight with them).
export function checkRuntimeEnvironment(env: Environment): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], code: string, message: string) => findings.push({ level, code, message });
  const url = env.DATABASE_URL;
  let runtimeUser = '';
  let runtimePassword = '';
  if (!url) add('error', 'missing', 'DATABASE_URL is required.');
  else {
    try {
      const parsed = new URL(url);
      const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
      runtimeUser = decodeURIComponent(parsed.username);
      runtimePassword = decodeURIComponent(parsed.password);
      const local = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      if (DEVELOPMENT_DATABASES.includes(database) || (local && (parsed.port || '5432') === '5432')) {
        add('error', 'dev-stack', 'DATABASE_URL points at the development stack (port 5432 on this host or a development database).');
      }
      if (runtimeUser === 'postgres' || DEVELOPMENT_DATABASES.includes(runtimeUser)) {
        add('error', 'app-db-user', 'DATABASE_URL must use a dedicated least-privilege application role (not postgres or a development role).');
      }
    } catch {
      add('error', 'database-url', 'DATABASE_URL is not a valid URL.');
    }
  }

  const hasRoleSeparationContext =
    'KAIDA_APP_DB_USER' in env
    || 'KAIDA_APP_DB_PASSWORD' in env
    || 'KAIDA_DB_USER' in env
    || 'KAIDA_DB_PASSWORD' in env
    || 'MIGRATOR_DATABASE_URL' in env;

  if (hasRoleSeparationContext) {
    let migratorUser = env.KAIDA_DB_USER ?? '';
    let migratorPassword = env.KAIDA_DB_PASSWORD ?? '';
    if (env.MIGRATOR_DATABASE_URL) {
      try {
        const parsedMigrator = new URL(env.MIGRATOR_DATABASE_URL);
        if (!migratorUser) migratorUser = decodeURIComponent(parsedMigrator.username);
        if (!migratorPassword) migratorPassword = decodeURIComponent(parsedMigrator.password);
      } catch {
        add('error', 'database-url', 'MIGRATOR_DATABASE_URL is not a valid URL.');
      }
    }

    const appUser = env.KAIDA_APP_DB_USER;
    if (!appUser) {
      add('error', 'missing', 'KAIDA_APP_DB_USER is required.');
    } else if (!/^[a-z][a-z0-9_]{2,62}$/.test(appUser) || appUser === 'postgres' || DEVELOPMENT_DATABASES.includes(appUser)) {
      add('error', 'app-db-user', 'KAIDA_APP_DB_USER must be 3..63 lowercase letters, digits and underscores, and must not be postgres or a development role.');
    } else if (migratorUser && appUser === migratorUser) {
      add('error', 'app-db-role-separation', 'KAIDA_APP_DB_USER must differ from KAIDA_DB_USER (the application must not run as the schema owner or superuser).');
    }
    if (migratorUser && runtimeUser && runtimeUser === migratorUser) {
      add('error', 'app-db-role-separation', 'DATABASE_URL must connect as KAIDA_APP_DB_USER rather than KAIDA_DB_USER.');
    }

    const appPassword = env.KAIDA_APP_DB_PASSWORD;
    if (!appPassword) {
      add('error', 'missing', 'KAIDA_APP_DB_PASSWORD is required.');
    } else if (!/^[A-Za-z0-9]{16,}$/.test(appPassword)) {
      add('error', 'app-db-password', 'KAIDA_APP_DB_PASSWORD must be at least 16 letters or digits (it is used inside a connection URL).');
    } else if (migratorPassword && appPassword === migratorPassword) {
      add('error', 'app-db-password-reuse', 'KAIDA_APP_DB_PASSWORD must differ from KAIDA_DB_PASSWORD.');
    }
    if (migratorPassword && runtimePassword && runtimePassword === migratorPassword) {
      add('error', 'app-db-password-reuse', 'DATABASE_URL must not reuse KAIDA_DB_PASSWORD.');
    }
  }

  if (!HEX_64.test(env.IDENTITY_OTP_HMAC_SECRET_HEX ?? '')) add('error', 'secret-format', 'IDENTITY_OTP_HMAC_SECRET_HEX must be 64 hexadecimal characters.');
  if (env.IDENTITY_COOKIE_SECURE !== 'true') add('error', 'cookie-secure', 'IDENTITY_COOKIE_SECURE must be true.');
  if (!env.PHOTO_STORAGE_DIR) add('error', 'missing', 'PHOTO_STORAGE_DIR is required.');
  // perf-photos: the derived public copies (optional) live apart from the original photos that R2 backs up.
  if (env.PHOTO_STORAGE_DIR && env.PUBLIC_PHOTO_DIR && publicPhotoDirectoryOverlaps(env.PHOTO_STORAGE_DIR, env.PUBLIC_PHOTO_DIR)) {
    add('error', 'public-photos-dir', 'PUBLIC_PHOTO_DIR must differ from PHOTO_STORAGE_DIR and must not be inside it or contain it.');
  }
  const bind = decideBindAddress(env.KAIDA_BIND_ADDRESS, env.KAIDA_PRIVATE_TEST_ACK);
  if (!bind.ok) add('error', 'bind-address', bind.reason);
  checkOtpDeliveryProductionConfig(env, add);
  checkPerimeterAndRetentionConfig(env, add);
  return findings;
}
