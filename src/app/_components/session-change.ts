// No account data is broadcast or persisted. Private callers discard in-flight work on every session change.
import { invalidateTestModeSession } from './test-mode-guard';

const eventName = 'kaida-session-change';
let tabSource: string | undefined;
const source = () => tabSource ??= crypto.randomUUID();
export function announceSessionChange(revalidate = true) {
  invalidateTestModeSession('session_change');
  window.dispatchEvent(new CustomEvent(eventName, { detail: { revalidate } }));
  try { const channel = new BroadcastChannel(eventName); channel.postMessage({ source: source(), revalidate }); channel.close(); } catch { /* Focus revalidation still applies. */ }
}
export function watchSessionChanges(changed: (revalidate: boolean) => void) {
  const notify = (revalidate: boolean) => {
    invalidateTestModeSession('session_change');
    changed(revalidate);
  };
  const local = (event: Event) => notify((event as CustomEvent<{ revalidate?: boolean }>).detail?.revalidate !== false);
  window.addEventListener(eventName, local);
  let channel: BroadcastChannel | undefined;
  try { channel = new BroadcastChannel(eventName); channel.onmessage = event => { if (event.data?.source !== source()) notify(event.data?.revalidate !== false); }; } catch { /* No broadcast support. */ }
  return () => { window.removeEventListener(eventName, local); channel?.close(); };
}
