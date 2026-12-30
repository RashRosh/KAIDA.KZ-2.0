import { describe, expect, it } from 'vitest';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import type { BuyerKey } from '../../src/i18n/keys';
import {
  formatKzPhoneInput,
  getAuthDeliveryChannelNotice,
  resolveAuthDeliveryChannel,
  validateAuthOtp,
  validateAuthPhone,
} from '../../src/app/_components/AuthModal';

const tRu = (key: BuyerKey) => buyerRu[key];
const tKk = (key: BuyerKey) => buyerKk[key];

describe('AuthModal phone formatting and paste normalization (UI-34-01)', () => {
  it('formats standard +7 and 8 Kazakhstan numbers cleanly', () => {
    expect(formatKzPhoneInput('')).toBe('');
    expect(formatKzPhoneInput('+77001234567')).toBe('+7 700 123 45 67');
    expect(formatKzPhoneInput('87001234567')).toBe('+7 700 123 45 67');
    expect(formatKzPhoneInput('8 (700) 123-45-67')).toBe('+7 700 123 45 67');
  });

  it('never duplicates +7 when pasting a full +7 or 8 number after an existing +7 prefix', () => {
    expect(formatKzPhoneInput('+7 +7 700 123 45 67')).toBe('+7 700 123 45 67');
    expect(formatKzPhoneInput('+7+77001234567')).toBe('+7 700 123 45 67');
    expect(formatKzPhoneInput('+7 87001234567')).toBe('+7 700 123 45 67');
    expect(formatKzPhoneInput('+7 8 (700) 123-45-67')).toBe('+7 700 123 45 67');
  });

  it('accepts a pasted 10-digit national number without dropping the leading 7', () => {
    expect(formatKzPhoneInput('7001234567')).toBe('+7 700 123 45 67');
  });

  it('does not shift digits if an extra digit is typed at the end of a formatted number', () => {
    expect(formatKzPhoneInput('+7 700 123 45 678')).toBe('+7 700 123 45 67');
  });
});

describe('AuthModal phone and OTP validation messages (UI-34-01, UI-34-02)', () => {
  it('distinguishes empty phone vs incomplete phone vs valid phone in RU and KK', () => {
    expect(validateAuthPhone('', tRu)).toEqual({
      ok: false,
      kind: 'empty',
      message: 'Введите номер телефона',
    });
    expect(validateAuthPhone('+7', tRu)).toEqual({
      ok: false,
      kind: 'empty',
      message: 'Введите номер телефона',
    });
    expect(validateAuthPhone('', tKk)).toEqual({
      ok: false,
      kind: 'empty',
      message: 'Телефон нөмірін енгізіңіз',
    });

    expect(validateAuthPhone('+7 700 123', tRu)).toEqual({
      ok: false,
      kind: 'incomplete',
      message: 'После +7 нужно 10 цифр',
    });
    expect(validateAuthPhone('+7 700 123 45 6', tKk)).toEqual({
      ok: false,
      kind: 'incomplete',
      message: '+7 кейін 10 цифр қажет',
    });

    expect(validateAuthPhone('+7 700 123 45 67', tRu)).toEqual({
      ok: true,
      normalized: '+77001234567',
    });
    expect(validateAuthPhone('8 (701) 555-66-77', tKk)).toEqual({
      ok: true,
      normalized: '+77015556677',
    });
  });

  it('validates 6-digit OTP code distinctly for empty vs incomplete vs complete', () => {
    expect(validateAuthOtp('', tRu)).toEqual({
      ok: false,
      kind: 'empty',
      message: 'Введите код из 6 цифр',
    });
    expect(validateAuthOtp('123', tRu)).toEqual({
      ok: false,
      kind: 'incomplete',
      message: 'Нужны все 6 цифр кода',
    });
    expect(validateAuthOtp('123', tKk)).toEqual({
      ok: false,
      kind: 'incomplete',
      message: 'Кодтың барлық 6 цифрын енгізіңіз',
    });
    expect(validateAuthOtp('123456', tRu)).toEqual({
      ok: true,
      code: '123456',
    });
  });
});

describe('AuthModal delivery channel notice (UI-34-03)', () => {
  it('names the active delivery channel clearly in RU and KK without leaking test code wording', () => {
    expect(resolveAuthDeliveryChannel('telegram')).toBe('telegram');
    expect(resolveAuthDeliveryChannel('sms')).toBe('sms');

    expect(getAuthDeliveryChannelNotice('telegram', tRu)).toContain('Telegram-бот KAIDA');
    expect(getAuthDeliveryChannelNotice('telegram', tKk)).toContain('KAIDA Telegram-ботына');
    expect(getAuthDeliveryChannelNotice('sms', tRu)).toContain('SMS');
    expect(getAuthDeliveryChannelNotice('sms', tKk)).toContain('SMS');
    expect(getAuthDeliveryChannelNotice('test', tRu)).not.toMatch(/Тестовый режим|Тестовый код/);
    expect(getAuthDeliveryChannelNotice(null, tRu)).toContain('Получить код');
  });
});
