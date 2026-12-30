import { afterEach, expect, it, vi } from 'vitest';
import { getSupportWhatsappFromEnv, resolveSupportWhatsapp } from '../../src/modules/legal/support-whatsapp';

afterEach(() => vi.unstubAllEnvs());

it('reads the current support number each time and has no fallback', () => {
  const key = 'NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE';
  vi.stubEnv(key, undefined);
  expect(getSupportWhatsappFromEnv()).toBeNull();
  vi.stubEnv(key, '+7 000 000-00-00');
  expect(getSupportWhatsappFromEnv()).toEqual({
    phone: '70000000000', displayPhone: '+70000000000', url: 'https://wa.me/70000000000',
  });
  vi.stubEnv(key, '');
  expect(getSupportWhatsappFromEnv()).toBeNull();
});

it.each(['12025550100', '+12025550100', ' +1 202-555-0100 '])('normalizes %s', (raw) => {
  expect(resolveSupportWhatsapp(raw)?.url).toBe('https://wa.me/12025550100');
});

it.each([null, undefined, '', ' ', '0123456789', '123456789', '1234567890123456',
  '++12025550100', '+1--2025550100', '12025550100-', '+1 202+5550100', '12025550100x',
  'https://wa.me/12025550100', '12025550100?text=x', '12025\n550100',
])('hides missing or malformed configuration %s', (raw) => {
  expect(resolveSupportWhatsapp(raw)).toBeNull();
});
