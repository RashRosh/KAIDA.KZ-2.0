import { describe, expect, it } from 'vitest';
import { isAllowedWebPushEndpoint, MAX_PUSH_SUBSCRIPTIONS_PER_USER } from '@/modules/reminders/application/push-endpoint-policy';

describe('Web Push endpoint policy (PH4)', () => {
  it('exposes the 5-device per-user subscription cap', () => {
    expect(MAX_PUSH_SUBSCRIPTIONS_PER_USER).toBe(5);
  });

  it('allows standard HTTPS browser Web Push service domains on default port 443', () => {
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com/fcm/send/abc-123')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://eu-west.push.services.mozilla.com/wpush/v2/xyz')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://web.push.apple.com/Q1w2e3r4')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://us-east.push.apple.com/Q1w2e3r4')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://wns2-db5p.notify.windows.com/w/?token=abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://db5p.notify.windows.com/w/?token=abc')).toBe(true);
  });

  it('rejects non-HTTPS, custom ports, credentials, raw IPs, internal hosts, bare parent suffixes, and arbitrary domains', () => {
    expect(isAllowedWebPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com/')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://127.0.0.1/fcm/send/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://localhost/push/1')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://evil.example.com/fcm.googleapis.com/send')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://notfcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://push.services.mozilla.com/wpush/v2/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://push.apple.com/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://notify.windows.com/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('not-a-url')).toBe(false);
  });
});
