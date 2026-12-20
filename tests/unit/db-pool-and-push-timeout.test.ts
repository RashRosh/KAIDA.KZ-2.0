import { describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';
import { createDatabase, readDatabasePoolConfig } from '../../src/db/client';
import { createWebPushSender } from '../../src/modules/reminders/infrastructure/web-push-sender';

describe('PH2 database pool sizing and statement_timeout (createDatabase)', () => {
  it('defaults to max=15 and statementTimeoutMs=15000 when env vars are unset', () => {
    expect(readDatabasePoolConfig({})).toEqual({
      max: 15,
      statementTimeoutMs: 15_000,
    });

    const { pool } = createDatabase('postgresql://nobody:secret@127.0.0.1:54399/kaida_unit', { env: {} });
    try {
      expect(pool.options.max).toBe(15);
      expect(pool.options.statement_timeout).toBe(15_000);
    } finally {
      void pool.end();
    }
  });

  it('honors valid DATABASE_POOL_MAX and DATABASE_STATEMENT_TIMEOUT_MS overrides and disabling via 0', () => {
    expect(
      readDatabasePoolConfig({
        DATABASE_POOL_MAX: '24',
        DATABASE_STATEMENT_TIMEOUT_MS: '8000',
      }),
    ).toEqual({
      max: 24,
      statementTimeoutMs: 8_000,
    });

    expect(
      readDatabasePoolConfig({
        DATABASE_POOL_MAX: '2',
        DATABASE_STATEMENT_TIMEOUT_MS: '0',
      }),
    ).toEqual({
      max: 2,
      statementTimeoutMs: undefined,
    });

    const { pool } = createDatabase('postgresql://nobody:secret@127.0.0.1:54399/kaida_unit', {
      statementTimeoutMs: 0,
      max: 4,
      env: {},
    });
    try {
      expect(pool.options.max).toBe(4);
      expect(pool.options.statement_timeout).toBeUndefined();
    } finally {
      void pool.end();
    }
  });

  it('falls back safely to 15 and 15000 on out-of-range or malformed env values', () => {
    for (const badMax of ['0', '1', '51', '-5', 'abc']) {
      expect(readDatabasePoolConfig({ DATABASE_POOL_MAX: badMax }).max, badMax).toBe(15);
    }
    for (const badTimeout of ['-1', '50', '900000', 'abc']) {
      expect(
        readDatabasePoolConfig({ DATABASE_STATEMENT_TIMEOUT_MS: badTimeout }).statementTimeoutMs,
        badTimeout,
      ).toBe(15_000);
    }
  });
});

describe('PH2 Web Push sender socket timeout (createWebPushSender)', () => {
  const vapid = webpush.generateVAPIDKeys();
  const config = {
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:ops@example.kz',
  };
  const target = {
    endpoint: 'https://push.example.test/sub-1',
    p256dh: 'p256dh-val',
    auth: 'auth-val',
  };

  it('passes an explicit 10_000 ms socket timeout to webpush.sendNotification and maps timeout/410 outcomes', async () => {
    const spy = vi.spyOn(webpush, 'sendNotification').mockResolvedValueOnce({
      statusCode: 201,
      body: '',
      headers: {},
    });
    try {
      const send = createWebPushSender(config);
      expect(await send(target, '{"title":"t"}')).toBe('ok');
      expect(spy).toHaveBeenCalledWith(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        '{"title":"t"}',
        { TTL: 12 * 60 * 60, timeout: 10_000 },
      );

      spy.mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }));
      expect(await send(target, '{"title":"t"}')).toBe('gone');

      spy.mockRejectedValueOnce(new Error('Socket timeout'));
      expect(await send(target, '{"title":"t"}')).toBe('failed');
    } finally {
      spy.mockRestore();
    }
  });
});
