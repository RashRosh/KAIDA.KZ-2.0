import type { BuyerActionChannel, BuyerActionEvent, BuyerActionSurface } from '@/modules/buyer-action-events/contracts/buyer-action-event.contract';

// buyer-action-events §3.3–§3.4: report one tap on «Маршрут» or a contact button without delaying the link. Fire and forget:
// nothing is awaited, a failure is silent. A repeat of the same Offer + action + channel within 10 s (a double tap) is not sent.
export const ACTION_EVENT_REPEAT_WINDOW_MS = 10_000;
const MAX_REMEMBERED = 50;
const lastSent = new Map<string, number>();

export function contactChannel(label: 'Позвонить' | 'WhatsApp' | 'Telegram'): BuyerActionChannel {
  return label === 'Позвонить' ? 'phone' : label === 'WhatsApp' ? 'whatsapp' : 'telegram';
}

export function shouldSendActionEvent(key: string, now: number, sent: Map<string, number> = lastSent): boolean {
  const previous = sent.get(key);
  if (previous !== undefined && now - previous < ACTION_EVENT_REPEAT_WINDOW_MS) return false;
  sent.delete(key);
  sent.set(key, now);
  while (sent.size > MAX_REMEMBERED) sent.delete(sent.keys().next().value as string);
  return true;
}

export function reportBuyerAction(offerId: string, surface: BuyerActionSurface, channel?: BuyerActionChannel) {
  try {
    const event: BuyerActionEvent = channel === undefined ? { action: 'route', surface } : { action: 'contact', channel, surface };
    if (!shouldSendActionEvent(`${offerId}\0${event.action}\0${channel ?? ''}`, Date.now())) return;
    const url = `/api/offers/${encodeURIComponent(offerId)}/action-events`;
    const body = JSON.stringify(event);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) return;
    void fetch(url, { method: 'POST', body, keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => {});
  } catch {
    // never affects the link
  }
}
