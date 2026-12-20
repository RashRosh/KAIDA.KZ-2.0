import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTelegramChat } from '../../src/modules/identity/delivery/telegram-bot-api';
import {
  parseTelegramPrivateSender,
  parseTelegramWebhookUpdate,
  TELEGRAM_CONTACT_START_PREFIX,
} from '../../src/modules/identity/delivery/telegram-webhook-schema';
import { projectPointPublicContacts, publicTelegramUsername } from '../../src/modules/locations/details/point-public-contacts';
import { usernameFromTelegram } from '../../src/modules/sellers/telegram-contact/telegram-contact.application';
import { formatTelegramContactLinkedMessage, formatTelegramContactLinkExpiredMessage } from '../../src/modules/sellers/telegram-contact/telegram-contact-bot-messages';
import { kk, ru } from '../../src/i18n/messages';

// seller-tg-contact §12 (unit): webhook parsing of `/start pc_<token>` and `from.username`, the username from Telegram,
// the D-1 = A / 30-day buyer projection and the getChat client.
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-20T10:00:00.000Z');

describe('webhook parsing', () => {
  it('reads the optional from.username of a private non-bot sender, and nothing from groups or bots', () => {
    const update = (from: Record<string, unknown>, type = 'private') => ({ update_id: 1, message: { from, chat: { id: 5001, type }, text: 'привет' } });
    expect(parseTelegramPrivateSender(update({ id: 5001, is_bot: false, username: 'Kaida_Shop' }))).toEqual({ telegramUserId: 5001, username: 'Kaida_Shop' });
    expect(parseTelegramPrivateSender(update({ id: 5001, is_bot: false }))).toEqual({ telegramUserId: 5001, username: null });
    expect(parseTelegramPrivateSender(update({ id: 5001, is_bot: false, username: 'shop' }, 'group'))).toBeNull();
    expect(parseTelegramPrivateSender(update({ id: 5001, is_bot: true, username: 'some_bot' }))).toBeNull();
    expect(parseTelegramPrivateSender({ update_id: 'x' })).toBeNull();
  });

  it('a pc_ link token is a regular /start token for the parser; the P2 shape of the update is unchanged', () => {
    const token = `${TELEGRAM_CONTACT_START_PREFIX}${'A'.repeat(43)}`;
    expect(parseTelegramWebhookUpdate({
      update_id: 2,
      message: { from: { id: 5001, is_bot: false, username: 'kaida_shop' }, chat: { id: 5001, type: 'private' }, text: `/start ${token}` },
    })).toEqual({ kind: 'start', telegramUserId: 5001, telegramChatId: 5001, token });
    expect(token.length).toBeLessThanOrEqual(64);
  });
});

describe('username from Telegram', () => {
  it.each([
    ['Kaida_Shop', 'kaida_shop'],
    ['@kaida_shop', 'kaida_shop'],
    ['abcd', null],
    ['_shop_', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%s → %s', (raw, expected) => {
    expect(usernameFromTelegram(raw)).toBe(expected);
  });
});

describe('buyer projection of a point Telegram (D-1 = A, 30 days)', () => {
  const linked = { telegramUsername: 'kaida_shop', telegramVerifiedAt: new Date(NOW.getTime() - 40 * DAY) };

  it('is public only when the point shows the bot-linked Telegram and the username was checked within 30 days', () => {
    expect(publicTelegramUsername({ ...linked, telegramCheckedAt: NOW }, NOW)).toBe('kaida_shop');
    expect(publicTelegramUsername({ ...linked, telegramCheckedAt: new Date(NOW.getTime() - 30 * DAY) }, NOW)).toBe('kaida_shop');
    expect(publicTelegramUsername({ ...linked, telegramCheckedAt: new Date(NOW.getTime() - 30 * DAY - 1) }, NOW)).toBeNull();
    expect(publicTelegramUsername({ ...linked, telegramVerifiedAt: null, telegramCheckedAt: NOW }, NOW)).toBeNull();
    expect(publicTelegramUsername({ ...linked, telegramCheckedAt: null }, NOW)).toBeNull();
    expect(publicTelegramUsername({ ...linked, telegramUsername: null, telegramCheckedAt: NOW }, NOW)).toBeNull();
    expect(publicTelegramUsername({ telegramUsername: 'kaida_shop' }, NOW)).toBeNull();
  });

  it('never adds Telegram to the verified numbers when it is not public', () => {
    expect(projectPointPublicContacts({ phoneE164: '+77010000001', whatsappPhoneE164: null, ...linked, telegramCheckedAt: new Date(NOW.getTime() - 31 * DAY) }, new Set(['+77010000001']), NOW))
      .toEqual({ contacts: { phoneE164: '+77010000001' } });
  });
});

describe('getChat client', () => {
  const config = { botToken: '123:TOKEN', apiBaseUrl: new URL('http://127.0.0.1:3198/') };
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(response: () => Promise<Response>) {
    const fetchMock = vi.fn(response);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('posts chat_id to getChat without following redirects and reads result.username', async () => {
    const fetchMock = stubFetch(json({ ok: true, result: { id: 77, type: 'private', username: 'Kaida_Shop' } }));
    expect(await getTelegramChat(config, 77)).toEqual({ ok: true, username: 'Kaida_Shop' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:3198/bot123:TOKEN/getChat');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', body: JSON.stringify({ chat_id: 77 }) });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('an account without a username, 400 chat not found, 5xx and a network failure or timeout', async () => {
    stubFetch(json({ ok: true, result: { id: 77, type: 'private' } }));
    expect(await getTelegramChat(config, 77)).toEqual({ ok: true, username: null });
    stubFetch(json({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }, 400));
    expect(await getTelegramChat(config, 77)).toEqual({ ok: false, reason: 'not_found' });
    stubFetch(json({ ok: false, error_code: 500, description: 'Internal' }, 500));
    expect(await getTelegramChat(config, 77)).toEqual({ ok: false, reason: 'unavailable' });
    stubFetch(async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); });
    expect(await getTelegramChat(config, 77)).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('bot replies and seller texts', () => {
  it('replies in the token locale', () => {
    expect(formatTelegramContactLinkedMessage('ru', 'shop_one')).toBe('Telegram @shop_one подключён к KAIDA.KZ. Вернитесь в кабинет и выберите точки, где показывать Telegram.');
    expect(formatTelegramContactLinkedMessage('kk', null)).toContain('«Қазір жаңарту»');
    expect(formatTelegramContactLinkedMessage('ru', null)).toContain('«Обновить сейчас»');
    expect(formatTelegramContactLinkExpiredMessage('ru')).toBe('Ссылка устарела. Получите новую в кабинете продавца KAIDA.KZ.');
  });

  const KEYS = [
    'pointDetails.telegramConnect', 'pointDetails.telegramConnectHelp', 'pointDetails.telegramOpenBot', 'pointDetails.telegramWaiting',
    'pointDetails.telegramUnavailable', 'pointDetails.telegramLinkedAs', 'pointDetails.telegramNoUsername', 'pointDetails.telegramShow',
    'pointDetails.telegramShowHelp', 'pointDetails.telegramRefresh', 'pointDetails.telegramDisconnect', 'pointDetails.telegramCheckFailed',
    'pointDetails.telegramRelink', 'pointDetails.telegramTooOften', 'pointDetails.telegramActionError',
  ] as const;
  // Short prepositions and conjunctions must not end a line (the rule of contact-default.test.ts).
  const SHORT_WORD = /(^|[ «(—·,. ])(в|во|на|с|со|к|ко|по|за|от|до|из|у|о|об|и|а|но|не|ни|да|же|ли|бы|для|при|про|над|под|без|или) /iu;

  it('has RU and KK texts for every new Seller key, the button names match the bot replies', () => {
    for (const key of KEYS) {
      expect((ru as Record<string, string>)[key], key).toBeTruthy();
      expect((kk as Record<string, string>)[key], key).toBeTruthy();
      expect((ru as Record<string, string>)[key], key).not.toMatch(SHORT_WORD);
    }
    expect(ru['pointDetails.telegramRefresh']).toBe('Обновить сейчас');
    expect(kk['pointDetails.telegramRefresh']).toBe('Қазір жаңарту');
    expect(ru['pointDetails.telegramShow']).toBe('Показывать мой Telegram');
  });
});
