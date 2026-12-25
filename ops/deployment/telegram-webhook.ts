import { pathToFileURL } from 'node:url';
import {
  TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH,
  validateTelegramApiBaseUrl,
} from '../../src/modules/identity/delivery/otp-delivery.config';
import { isValidPublicDomain, type Environment } from './preflight-rules';

const TELEGRAM_SETUP_TIMEOUT_MS = 10_000;
const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;

export type TelegramWebhookRegistrationResult =
  | {
      ok: true;
      webhookUrl: string;
      pendingUpdates: number;
      summary: string;
    }
  | {
      ok: false;
      reason: string;
    };

function scrubSecrets(message: string, secrets: readonly string[]): string {
  let cleaned = message;
  for (const secret of secrets) {
    if (secret) {
      cleaned = cleaned.split(secret).join('[REDACTED]');
    }
  }
  return cleaned;
}

export async function registerTelegramWebhook(
  env: Environment = process.env,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<TelegramWebhookRegistrationResult> {
  const domain = (env.KAIDA_PUBLIC_DOMAIN ?? '').trim();
  const botToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const webhookSecret = env.TELEGRAM_BOT_WEBHOOK_SECRET ?? '';
  const secrets = [botToken, webhookSecret];

  if (!domain || !isValidPublicDomain(domain)) {
    return {
      ok: false,
      reason:
        'KAIDA_PUBLIC_DOMAIN is required and must be a valid public DNS domain name (no scheme, path, port, localhost, or raw IP).',
    };
  }
  if (!botToken || /\s/.test(botToken) || botToken.length < 10) {
    return {
      ok: false,
      reason: 'TELEGRAM_BOT_TOKEN is required and must not contain whitespace.',
    };
  }
  if (!WEBHOOK_SECRET_PATTERN.test(webhookSecret)) {
    return {
      ok: false,
      reason: `TELEGRAM_BOT_WEBHOOK_SECRET must be ${TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH}-256 URL-safe characters.`,
    };
  }
  const apiBaseUrl = validateTelegramApiBaseUrl(env.TELEGRAM_API_BASE_URL);
  if ('invalid' in apiBaseUrl) {
    return {
      ok: false,
      reason: scrubSecrets(apiBaseUrl.invalid, secrets),
    };
  }

  const webhookUrl = `https://${domain}/api/integrations/telegram/webhook`;
  const base = apiBaseUrl.href.replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    const setResp = await fetchFn(`${base}/bot${botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ['message'],
        max_connections: 20,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(TELEGRAM_SETUP_TIMEOUT_MS),
    });

    const setBody = (await setResp.json().catch(() => null)) as {
      ok?: boolean;
      result?: boolean;
      error_code?: number;
      description?: string;
    } | null;

    if (!setResp.ok || !setBody || setBody.ok !== true || setBody.result !== true) {
      const status = setBody?.error_code ?? setResp.status;
      const desc = typeof setBody?.description === 'string' ? `: ${scrubSecrets(setBody.description, secrets)}` : '';
      return {
        ok: false,
        reason: `Telegram setWebhook failed (status ${status})${desc}`,
      };
    }

    const infoResp = await fetchFn(`${base}/bot${botToken}/getWebhookInfo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      redirect: 'error',
      signal: AbortSignal.timeout(TELEGRAM_SETUP_TIMEOUT_MS),
    });

    const infoBody = (await infoResp.json().catch(() => null)) as {
      ok?: boolean;
      result?: {
        url?: string;
        pending_update_count?: number;
        last_error_message?: string;
      };
    } | null;

    if (!infoResp.ok || !infoBody || infoBody.ok !== true || !infoBody.result) {
      return {
        ok: false,
        reason: `Telegram getWebhookInfo check failed (status ${infoResp.status}).`,
      };
    }

    if (infoBody.result.url !== webhookUrl) {
      return {
        ok: false,
        reason: `Telegram getWebhookInfo returned unexpected URL (${scrubSecrets(String(infoBody.result.url ?? 'empty'), secrets)}).`,
      };
    }

    const pendingUpdates =
      typeof infoBody.result.pending_update_count === 'number' ? infoBody.result.pending_update_count : 0;
    const summary = `Telegram webhook registered and verified: ${webhookUrl} (allowed_updates=message, pending_updates=${pendingUpdates}).`;
    return {
      ok: true,
      webhookUrl,
      pendingUpdates,
      summary,
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'network error';
    return {
      ok: false,
      reason: `Telegram webhook registration failed: ${scrubSecrets(rawMsg, secrets)}`,
    };
  }
}

const isMain =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  registerTelegramWebhook(process.env).then(
    (result) => {
      if (result.ok) {
        console.log(result.summary);
        process.exitCode = 0;
      } else {
        console.error(`ERROR telegram-webhook: ${result.reason}`);
        process.exitCode = 2;
      }
    },
    () => {
      console.error('ERROR telegram-webhook: unexpected failure.');
      process.exitCode = 3;
    },
  );
}
