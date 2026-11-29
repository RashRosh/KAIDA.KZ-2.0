import { describe, expect, it } from 'vitest';
import { readBuyerActionEventsConfig } from '../../src/modules/buyer-action-events/config';
import { buyerActionEventSchema } from '../../src/modules/buyer-action-events/contracts/buyer-action-event.contract';
import { ACTION_EVENT_REPEAT_WINDOW_MS, contactChannel, shouldSendActionEvent } from '../../src/app/(buyer)/_ui/buyer-action-events';

// buyer-action-events (docs/slices/buyer-action-events): configuration, the strict body and the client double-tap window.

describe('buyer action events configuration', () => {
  it('defaults to dev, 90 days, a 250 ms budget and 3 unfinished writes', () => {
    expect(readBuyerActionEventsConfig({})).toEqual({ origin: 'dev', retentionDays: 90, writeBudgetMs: 250, maxPendingWrites: 3 });
  });
  it('is organic only by an explicit setting; synthetic and unknown values fall back to dev', () => {
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_ORIGIN: 'organic' }).origin).toBe('organic');
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_ORIGIN: 'test' }).origin).toBe('test');
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_ORIGIN: 'synthetic' }).origin).toBe('dev');
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_ORIGIN: 'production' }).origin).toBe('dev');
  });
  it('takes valid numbers and falls back on garbage', () => {
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_RETENTION_DAYS: '30', BUYER_ACTION_EVENTS_WRITE_BUDGET_MS: '100', BUYER_ACTION_EVENTS_MAX_PENDING_WRITES: '5' }))
      .toEqual({ origin: 'dev', retentionDays: 30, writeBudgetMs: 100, maxPendingWrites: 5 });
    expect(readBuyerActionEventsConfig({ BUYER_ACTION_EVENTS_RETENTION_DAYS: '0', BUYER_ACTION_EVENTS_WRITE_BUDGET_MS: 'x', BUYER_ACTION_EVENTS_MAX_PENDING_WRITES: '1.5' }))
      .toEqual({ origin: 'dev', retentionDays: 90, writeBudgetMs: 250, maxPendingWrites: 3 });
  });
});

describe('the tap body', () => {
  it('accepts a route without channel and a contact with one of three channels', () => {
    expect(buyerActionEventSchema.parse({ action: 'route', surface: 'search' })).toEqual({ action: 'route', surface: 'search' });
    for (const channel of ['phone', 'whatsapp', 'telegram']) {
      expect(buyerActionEventSchema.safeParse({ action: 'contact', channel, surface: 'offer' }).success).toBe(true);
    }
  });
  it('refuses unknown fields, channels, actions and surfaces, a route with a channel and a contact without one', () => {
    const refused = [
      { action: 'route', surface: 'search', channel: 'phone' },
      { action: 'contact', surface: 'search' },
      { action: 'contact', channel: 'email', surface: 'search' },
      { action: 'share', surface: 'offer' },
      { action: 'route', surface: 'nearby' },
      { action: 'route', surface: 'offer', sellerId: '00000000-0000-4000-8000-000000000000' },
      { action: 'route', surface: 'offer', userId: 'x' },
      null,
      'route',
    ];
    for (const body of refused) expect(buyerActionEventSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });
});

describe('the client', () => {
  it('maps the contact buttons to channels', () => {
    expect(contactChannel('Позвонить')).toBe('phone');
    expect(contactChannel('WhatsApp')).toBe('whatsapp');
    expect(contactChannel('Telegram')).toBe('telegram');
  });
  it('drops a repeat of the same key within 10 s and sends it again after the window', () => {
    const sent = new Map<string, number>();
    expect(shouldSendActionEvent('a', 1_000, sent)).toBe(true);
    expect(shouldSendActionEvent('a', 1_000 + ACTION_EVENT_REPEAT_WINDOW_MS - 1, sent)).toBe(false);
    expect(shouldSendActionEvent('b', 1_500, sent)).toBe(true);
    expect(shouldSendActionEvent('a', 1_000 + ACTION_EVENT_REPEAT_WINDOW_MS, sent)).toBe(true);
  });
  it('the window counts from the last sent tap, not from dropped ones', () => {
    const sent = new Map<string, number>();
    shouldSendActionEvent('a', 0, sent);
    shouldSendActionEvent('a', 9_000, sent);
    expect(shouldSendActionEvent('a', 10_000, sent)).toBe(true);
  });
  it('remembers a bounded number of keys', () => {
    const sent = new Map<string, number>();
    for (let i = 0; i < 80; i++) shouldSendActionEvent(`k${i}`, i, sent);
    expect(sent.size).toBe(50);
    expect(sent.has('k0')).toBe(false);
  });
});
