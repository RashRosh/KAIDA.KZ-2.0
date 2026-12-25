import { describe, expect, it } from 'vitest';
import { parseTelegramPrivateSender, parseTelegramWebhookUpdate } from '@/modules/identity/delivery/telegram-webhook-schema';

describe('Telegram webhook long message resilience (PH4)', () => {
  it('classifies valid Telegram updates with message text > 512 chars (up to 4096+ chars) as ignore (200 OK) instead of null (400)', () => {
    const longText = 'Цемент М400 2800 тг мешок 50 кг\n'.repeat(140); // > 4000 chars
    expect(longText.length).toBeGreaterThan(4000);

    const payload = {
      update_id: 900101,
      message: {
        message_id: 42,
        from: { id: 777001, is_bot: false, username: 'almaty_seller' },
        chat: { id: 777001, type: 'private' },
        text: longText,
      },
    };

    expect(parseTelegramWebhookUpdate(payload)).toEqual({ kind: 'ignore' });
    expect(parseTelegramPrivateSender(payload)).toEqual({
      telegramUserId: 777001,
      username: 'almaty_seller',
    });
  });

  it('still rejects malformed non-Telegram payloads without an integer update_id as null (400)', () => {
    expect(parseTelegramWebhookUpdate({})).toBeNull();
    expect(parseTelegramWebhookUpdate({ update_id: 'bad' })).toBeNull();
    expect(parseTelegramWebhookUpdate(null)).toBeNull();
  });

  it('still parses /start <token> commands <= 512 chars normally', () => {
    const token = 'abcdefghijklmnop123456';
    const payload = {
      update_id: 900102,
      message: {
        message_id: 43,
        from: { id: 777001, is_bot: false },
        chat: { id: 777001, type: 'private' },
        text: `/start ${token}`,
      },
    };
    expect(parseTelegramWebhookUpdate(payload)).toEqual({
      kind: 'start',
      telegramUserId: 777001,
      telegramChatId: 777001,
      token,
    });
  });
});
