import { defineConfig } from '@playwright/test';
import { NEARBY_RADIUS_METERS_DEFAULT } from './src/modules/discovery/config/discovery.config';
import { testDatabaseUrl } from './tests/integration/database';
import { returningVisitorState } from './tests/e2e/browser-state';
import { REAL_PARSER_E2E_PHONES, REPLAY_STUB_PORT } from './tests/e2e/real-parser-e2e';
import { VOICE_E2E_PHONES } from './tests/e2e/voice-input-e2e';
import { PHOTO_E2E_PHONES } from './tests/e2e/photo-input-e2e';
import {
  E2E_TELEGRAM_BOT_TOKEN,
  E2E_TELEGRAM_BOT_USERNAME,
  E2E_TELEGRAM_WEBHOOK_SECRET,
  PILOT_AUTH_OPERATOR_PHONES,
  PILOT_AUTH_SERVER_PORT,
  TELEGRAM_STUB_BASE_URL,
  TELEGRAM_STUB_PORT,
} from './tests/e2e/pilot-auth-e2e';
import {
  AUTOCALL_STUB_BASE_URL,
  AUTOCALL_STUB_PORT,
  E2E_AUTOCALL_ALLOW_LOOPBACK_MOCK,
  E2E_AUTOCALL_API_TOKEN,
  SMS_AUTH_SERVER_PORT,
} from './tests/e2e/autocall-sms-e2e';

const identityTestSecret = '1111111111111111111111111111111111111111111111111111111111111111';
// seller-ai-text-real-parser: test-only key of the loopback replay stub (never used outside E2E).
const replayStubKey = 'e2e-replay-stub-key-0000000000000000000000';

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Flows start as a returning visitor: the language chosen (Russian) and First Entry already shown (stage 6B, one
    // central definition in tests/e2e/browser-state.ts). First Entry itself is covered from `firstVisitState`.
    storageState: returningVisitorState,
  },
  projects: [
    { name: 'mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
  ],
  // Two instances of one build: the default with the comment translator off (every existing flow must pass that
  // way) and one with the deterministic fake translator for seller-comment-translation.spec.ts. The second one also
  // runs seller text input in `real` mode against the loopback REPLAY stub (saved C2 answers, not a model) for
  // seller-text-real-parser.spec.ts; only the allowlisted test phones see it, everyone else sees it off.
  webServer: [...[false, true].map((translatorOn) => ({
    command: `pnpm start --hostname 127.0.0.1 --port ${translatorOn ? 3101 : 3100}`,
    url: `http://127.0.0.1:${translatorOn ? 3101 : 3100}`,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      SELLER_COMMENT_TRANSLATOR: translatorOn ? 'fake' : 'off',
      SELLER_TEXT_INPUT: translatorOn ? 'real' : 'fake',
      ...(translatorOn ? {
        SELLER_TEXT_PARSER_URL: `http://127.0.0.1:${REPLAY_STUB_PORT}`,
        SELLER_TEXT_PARSER_API_KEY: replayStubKey,
        SELLER_TEXT_PARSER_TIMEOUT_MS: '10000',
        SELLER_TEXT_PARSER_CONCURRENCY: '4',
        SELLER_TEXT_INPUT_ALLOWLIST: REAL_PARSER_E2E_PHONES.join(','),
        // P1 (pilot-legal-support-copy): enabled on 3101, unset (fail-closed) on 3100.
        NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME: '@kaidasup',
        NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE: '+7 000 000-00-00',
      } : {
        NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME: '',
        NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE: '',
        // seller-voice-input: deterministic `fake` recognition only for the voice test phones; voice stays off for
        // every other seller here and on the second server.
        SELLER_VOICE_INPUT: 'fake',
        SELLER_VOICE_INPUT_ALLOWLIST: VOICE_E2E_PHONES.join(','),
        SELLER_VOICE_FAKE_DELAY_MS: '700',
        SELLER_VOICE_STT_CONCURRENCY: '4',
        // seller-photo-input: the same for photos — deterministic `fake` recognition only for the photo test phones.
        SELLER_PHOTO_INPUT: 'fake',
        SELLER_PHOTO_INPUT_ALLOWLIST: PHOTO_E2E_PHONES.join(','),
        SELLER_PHOTO_FAKE_DELAY_MS: '700',
        SELLER_PHOTO_OCR_CONCURRENCY: '4',
      }),
      DATABASE_URL: testDatabaseUrl(),
      NEARBY_RADIUS_METERS: String(NEARBY_RADIUS_METERS_DEFAULT),
      IDENTITY_OTP_TTL_SECONDS: '300',
      IDENTITY_SESSION_TTL_SECONDS: '2592000',
      IDENTITY_OTP_HMAC_SECRET_HEX: identityTestSecret,
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'test',
      OTP_ALLOW_TEST_DELIVERY_IN_LOCAL_BUILD: '1',
      PILOT_SELLER_ALLOWLIST_MODE: 'off',
      NEXT_TELEMETRY_DISABLED: '1',
      OPERATOR_PHONES: '+77000038001,+77000039001,+77000991303,+77000991403,+77000992503,+77000994001,+77000994101,+77000997801,+77000997901',
      // S15C / D0: events written by E2E runs are test data, never organic demand.
      SEARCH_EVENTS_ORIGIN: 'test',
      BUYER_ACTION_EVENTS_ORIGIN: 'test',
      BUYER_REPORTS_LOCAL_TESTING: '1',
      // actuality-reminders: a test-only key pair (never used outside E2E) so the push button is shown.
      WEB_PUSH_VAPID_PUBLIC_KEY: 'BLqKKgoWp-Aio77mIlsfMm28kKhUg8cH52VsM5gMKE_WkKwy9jcxiz2S9ZaTA4QCL4_FXmgzOQd8BWlPYUvTpKE',
      WEB_PUSH_VAPID_PRIVATE_KEY: 'YSEabg270nHHi3ihJu2Pytv1hlIGROYZwnynExHsg7U',
      WEB_PUSH_SUBJECT: 'mailto:e2e@kaida.invalid',
    },
  })), {
    command: `pnpm start --hostname 127.0.0.1 --port ${PILOT_AUTH_SERVER_PORT}`,
    url: `http://127.0.0.1:${PILOT_AUTH_SERVER_PORT}`,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      DATABASE_URL: testDatabaseUrl(),
      NEARBY_RADIUS_METERS: String(NEARBY_RADIUS_METERS_DEFAULT),
      IDENTITY_OTP_TTL_SECONDS: '300',
      IDENTITY_SESSION_TTL_SECONDS: '2592000',
      IDENTITY_OTP_HMAC_SECRET_HEX: identityTestSecret,
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'telegram',
      TELEGRAM_BOT_TOKEN: E2E_TELEGRAM_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: E2E_TELEGRAM_BOT_USERNAME,
      TELEGRAM_BOT_WEBHOOK_SECRET: E2E_TELEGRAM_WEBHOOK_SECRET,
      TELEGRAM_API_BASE_URL: TELEGRAM_STUB_BASE_URL,
      PILOT_SELLER_ALLOWLIST_MODE: 'allowlist',
      PILOT_SELLER_PHONES: '',
      NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME: '@kaidasup',
      NEXT_TELEMETRY_DISABLED: '1',
      OPERATOR_PHONES: PILOT_AUTH_OPERATOR_PHONES.join(','),
      SEARCH_EVENTS_ORIGIN: 'test',
      BUYER_ACTION_EVENTS_ORIGIN: 'test',
      BUYER_REPORTS_LOCAL_TESTING: '1',
    },
  }, {
    command: `pnpm start --hostname 127.0.0.1 --port ${SMS_AUTH_SERVER_PORT}`,
    url: `http://127.0.0.1:${SMS_AUTH_SERVER_PORT}`,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      DATABASE_URL: testDatabaseUrl(),
      NEARBY_RADIUS_METERS: String(NEARBY_RADIUS_METERS_DEFAULT),
      IDENTITY_OTP_TTL_SECONDS: '300',
      IDENTITY_SESSION_TTL_SECONDS: '2592000',
      IDENTITY_OTP_HMAC_SECRET_HEX: identityTestSecret,
      IDENTITY_COOKIE_SECURE: 'false',
      OTP_DELIVERY_MODE: 'sms_telegram',
      AUTOCALL_API_TOKEN: E2E_AUTOCALL_API_TOKEN,
      AUTOCALL_API_BASE_URL: `${AUTOCALL_STUB_BASE_URL}/api/v1`,
      AUTOCALL_ALLOW_LOOPBACK_MOCK: E2E_AUTOCALL_ALLOW_LOOPBACK_MOCK,
      AUTOCALL_SMS_BRAND: 'ASTAP',
      AUTOCALL_SMS_DAILY_CAP: '200',
      AUTOCALL_SMS_TOTAL_CAP: '500',
      AUTOCALL_SMS_TIMEOUT_MS: '5000',
      TELEGRAM_BOT_TOKEN: E2E_TELEGRAM_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: E2E_TELEGRAM_BOT_USERNAME,
      TELEGRAM_BOT_WEBHOOK_SECRET: E2E_TELEGRAM_WEBHOOK_SECRET,
      TELEGRAM_API_BASE_URL: TELEGRAM_STUB_BASE_URL,
      PILOT_SELLER_ALLOWLIST_MODE: 'off',
      NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME: '@kaidasup',
      NEXT_TELEMETRY_DISABLED: '1',
      SEARCH_EVENTS_ORIGIN: 'test',
      BUYER_ACTION_EVENTS_ORIGIN: 'test',
      BUYER_REPORTS_LOCAL_TESTING: '1',
    },
  }, {
    command: `pnpm exec tsx tests/support/c2-replay-stub-server.ts ${REPLAY_STUB_PORT}`,
    url: `http://127.0.0.1:${REPLAY_STUB_PORT}/__stats`,
    reuseExistingServer: false,
    timeout: 60000,
    env: { STUB_PARSER_API_KEY: replayStubKey },
  }, {
    command: `pnpm exec tsx tests/support/telegram-bot-stub-server.ts ${TELEGRAM_STUB_PORT}`,
    url: `${TELEGRAM_STUB_BASE_URL}/__stats`,
    reuseExistingServer: false,
    timeout: 60000,
    env: { STUB_TELEGRAM_BOT_TOKEN: E2E_TELEGRAM_BOT_TOKEN },
  }, {
    command: `pnpm exec tsx tests/support/autocall-sms-stub-server.ts ${AUTOCALL_STUB_PORT}`,
    url: `${AUTOCALL_STUB_BASE_URL}/__stats`,
    reuseExistingServer: false,
    timeout: 60000,
    env: { STUB_AUTOCALL_API_TOKEN: E2E_AUTOCALL_API_TOKEN },
  }],
});
