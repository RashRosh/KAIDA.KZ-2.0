import { describe, expect, it } from 'vitest';
import { formatVapidEnvBlock, generateVapidKeyPair } from '../../ops/deployment/generate-vapid';
import { registerTelegramWebhook } from '../../ops/deployment/telegram-webhook';

describe('PH3 Telegram webhook registration CLI (registerTelegramWebhook)', () => {
  const botToken = '987654321:AAH_super_secret_bot_token_1234567890';
  const webhookSecret = 'wh_secret_token_0123456789abcdef0123456789';
  const validEnv = {
    KAIDA_PUBLIC_DOMAIN: 'pilot.kaida.kz',
    TELEGRAM_BOT_TOKEN: botToken,
    TELEGRAM_BOT_WEBHOOK_SECRET: webhookSecret,
    TELEGRAM_API_BASE_URL: 'http://127.0.0.1:19999',
  };

  it('calls setWebhook with HTTPS webhook URL, secret_token, allowed_updates=["message"], verifies getWebhookInfo, and never prints secrets', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      if (url.endsWith('/setWebhook')) {
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/getWebhookInfo')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: 'https://pilot.kaida.kz/api/integrations/telegram/webhook',
              has_custom_certificate: false,
              pending_update_count: 3,
              allowed_updates: ['message'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await registerTelegramWebhook(validEnv, { fetchImpl: fakeFetch });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.webhookUrl).toBe('https://pilot.kaida.kz/api/integrations/telegram/webhook');
      expect(result.pendingUpdates).toBe(3);
      expect(result.summary).not.toContain(botToken);
      expect(result.summary).not.toContain(webhookSecret);
    }

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(`http://127.0.0.1:19999/bot${botToken}/setWebhook`);
    expect(calls[0]!.init?.redirect).toBe('error');
    const sentPayload = JSON.parse(String(calls[0]!.init?.body)) as {
      url: string;
      secret_token: string;
      allowed_updates: string[];
      max_connections: number;
    };
    expect(sentPayload).toEqual({
      url: 'https://pilot.kaida.kz/api/integrations/telegram/webhook',
      secret_token: webhookSecret,
      allowed_updates: ['message'],
      max_connections: 20,
    });
    expect(calls[1]!.url).toBe(`http://127.0.0.1:19999/bot${botToken}/getWebhookInfo`);
  });

  it('refuses invalid KAIDA_PUBLIC_DOMAIN or missing Telegram config before making network calls', async () => {
    let called = false;
    const fakeFetch: typeof fetch = async () => {
      called = true;
      throw new Error('should not be called');
    };

    const badDomain = await registerTelegramWebhook(
      { ...validEnv, KAIDA_PUBLIC_DOMAIN: 'http://pilot.kaida.kz' },
      { fetchImpl: fakeFetch },
    );
    expect(badDomain.ok).toBe(false);
    expect(called).toBe(false);

    const badSecret = await registerTelegramWebhook(
      { ...validEnv, TELEGRAM_BOT_WEBHOOK_SECRET: 'short' },
      { fetchImpl: fakeFetch },
    );
    expect(badSecret.ok).toBe(false);
    expect(called).toBe(false);
  });

  it('scrubs bot token and webhook secret from error messages when Telegram API fails or returns mismatched webhook URL', async () => {
    const failingFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      throw new Error(`Network failure contacting ${url} with secret ${webhookSecret}`);
    };

    const netFail = await registerTelegramWebhook(validEnv, { fetchImpl: failingFetch });
    expect(netFail.ok).toBe(false);
    if (!netFail.ok) {
      expect(netFail.reason).not.toContain(botToken);
      expect(netFail.reason).not.toContain(webhookSecret);
    }

    const mismatchFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/setWebhook')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ ok: true, result: { url: 'https://wrong.example.com/hook', pending_update_count: 0 } }),
        { status: 200 },
      );
    };

    const mismatch = await registerTelegramWebhook(validEnv, { fetchImpl: mismatchFetch });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.reason).not.toContain(botToken);
      expect(mismatch.reason).not.toContain(webhookSecret);
    }
  });
});

describe('PH3 Web Push VAPID key generator (generateVapidKeyPair)', () => {
  it('generates distinct base64url VAPID public and private keys and formats an env block', () => {
    const first = generateVapidKeyPair();
    const second = generateVapidKeyPair();

    expect(first.publicKey).toMatch(/^[A-Za-z0-9_-]{80,100}$/);
    expect(first.privateKey).toMatch(/^[A-Za-z0-9_-]{40,50}$/);
    expect(first.publicKey).not.toBe(second.publicKey);
    expect(first.privateKey).not.toBe(second.privateKey);

    const block = formatVapidEnvBlock(first, 'mailto:propenza@gmail.com');
    expect(block).toContain(`WEB_PUSH_VAPID_PUBLIC_KEY=${first.publicKey}`);
    expect(block).toContain(`WEB_PUSH_VAPID_PRIVATE_KEY=${first.privateKey}`);
    expect(block).toContain('WEB_PUSH_SUBJECT=mailto:propenza@gmail.com');
  });
});
