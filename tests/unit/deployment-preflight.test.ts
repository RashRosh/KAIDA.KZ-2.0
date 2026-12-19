import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkEnvironment,
  checkRuntimeEnvironment,
  decideBindAddress,
  hasErrors,
  TELEGRAM_AUTH_NOTICE,
} from '../../ops/deployment/preflight-rules';

const good = {
  KAIDA_DB_USER: 'kaida_deploy',
  KAIDA_DB_PASSWORD: 'Zx81Qw2Lm9Pr4Tn7Vb3k',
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
  DATABASE_URL: 'postgresql://kaida_deploy:Zx81Qw2Lm9Pr4Tn7Vb3k@postgres:5432/kaida_deploy',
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

  it('forwards every runtime-required and P2 env var in ops/deployment/docker-compose.yml', () => {
    const compose = readFileSync(join(process.cwd(), 'ops', 'deployment', 'docker-compose.yml'), 'utf8');
    const blockMatch = /x-app-environment:\s*&app-environment\r?\n([\s\S]*?)\r?\n\r?\nservices:/.exec(compose);
    expect(blockMatch, 'x-app-environment block in docker-compose.yml').not.toBeNull();
    const block = blockMatch![1]!;
    const requiredKeys = [
      'DATABASE_URL',
      'IDENTITY_OTP_HMAC_SECRET_HEX',
      'IDENTITY_COOKIE_SECURE',
      'PHOTO_STORAGE_DIR',
      'OTP_DELIVERY_MODE',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_BOT_USERNAME',
      'TELEGRAM_BOT_WEBHOOK_SECRET',
      'TELEGRAM_API_BASE_URL',
      'PILOT_SELLER_ALLOWLIST_MODE',
      'PILOT_SELLER_PHONES',
      'NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME',
    ];
    for (const key of requiredKeys) {
      expect(block, `docker-compose.yml x-app-environment missing ${key}`).toMatch(new RegExp(`^\\s+${key}:`, 'm'));
    }
  });
});
