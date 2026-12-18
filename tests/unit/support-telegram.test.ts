import { afterEach, describe, expect, it } from 'vitest';
import { getSupportTelegramFromEnv, resolveSupportTelegram } from '../../src/modules/legal/support-telegram';

describe('resolveSupportTelegram (B-SUPPORT-TG)', () => {
  it('returns null when unset, empty, or whitespace-only (fail-closed)', () => {
    expect(resolveSupportTelegram(undefined)).toBeNull();
    expect(resolveSupportTelegram(null)).toBeNull();
    expect(resolveSupportTelegram('')).toBeNull();
    expect(resolveSupportTelegram('   \t\n  ')).toBeNull();
  });

  it('normalizes valid username, @handle, and t.me URL to canonical handle and link', () => {
    const expected = {
      username: 'kaidasup',
      handle: '@kaidasup',
      url: 'https://t.me/kaidasup',
    };
    expect(resolveSupportTelegram('kaidasup')).toEqual(expected);
    expect(resolveSupportTelegram('@kaidasup')).toEqual(expected);
    expect(resolveSupportTelegram('  @KaidaSup  ')).toEqual(expected);
    expect(resolveSupportTelegram('https://t.me/kaidasup')).toEqual(expected);
    expect(resolveSupportTelegram('t.me/KaidaSup/')).toEqual(expected);
  });

  it('returns null for invite links, channel paths, or invalid formats (fail-closed)', () => {
    expect(resolveSupportTelegram('https://t.me/+AbCdEf123')).toBeNull();
    expect(resolveSupportTelegram('https://t.me/joinchat/AbCdEf123')).toBeNull();
    expect(resolveSupportTelegram('https://t.me/c/123456/7')).toBeNull();
    expect(resolveSupportTelegram('https://t.me/kaidasup?start=1')).toBeNull();
    expect(resolveSupportTelegram('https://example.com/kaidasup')).toBeNull();
    expect(resolveSupportTelegram('abc')).toBeNull();
    expect(resolveSupportTelegram('123456')).toBeNull();
    expect(resolveSupportTelegram('kaida_')).toBeNull();
    expect(resolveSupportTelegram('kaida sup')).toBeNull();
    expect(resolveSupportTelegram('javascript:alert(1)')).toBeNull();
  });
});

describe('getSupportTelegramFromEnv', () => {
  const original = process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME;

  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME;
    else process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME = original;
  });

  it('reads NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME and stays fail-closed when unset', () => {
    delete process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME;
    expect(getSupportTelegramFromEnv()).toBeNull();

    process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME = '@kaidasup';
    expect(getSupportTelegramFromEnv()).toEqual({
      username: 'kaidasup',
      handle: '@kaidasup',
      url: 'https://t.me/kaidasup',
    });

    process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME = 'https://t.me/+invite';
    expect(getSupportTelegramFromEnv()).toBeNull();
  });
});
