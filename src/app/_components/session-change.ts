// No account data is broadcast or persisted. Private callers discard in-flight work on every session change.
import { invalidateTestModeSession } from './test-mode-guard';

const eventName = 'kaida-session-change';
let tabSource: string | undefined;
const source = () => tabSource ??= crypto.randomUUID();

const subscribers = new Set<(revalidate: boolean) => void>();
const invalidatedEvents = new WeakSet<Event>();
let localListener: ((event: Event) => void) | null = null;
let sharedChannel: BroadcastChannel | null = null;

function dispatchToSubscribers(revalidate: boolean, alreadyInvalidated: boolean) {
  if (!alreadyInvalidated) {
    invalidateTestModeSession('session_change');
  }
  for (const listener of Array.from(subscribers)) {
    try {
      listener(revalidate);
    } catch {
      // One subscriber error must never block remaining session-change listeners.
    }
  }
}

function attachSharedTransport() {
  if (localListener) return;
  localListener = (event: Event) => {
    const revalidate = (event as CustomEvent<{ revalidate?: boolean }>).detail?.revalidate !== false;
    dispatchToSubscribers(revalidate, invalidatedEvents.has(event));
  };
  window.addEventListener(eventName, localListener);
  try {
    sharedChannel = new BroadcastChannel(eventName);
    sharedChannel.onmessage = (event) => {
      if (event.data?.source !== source()) {
        dispatchToSubscribers(event.data?.revalidate !== false, false);
      }
    };
  } catch {
    /* Focus revalidation still applies. */
  }
}

function detachSharedTransportIfIdle() {
  if (subscribers.size > 0) return;
  if (localListener) {
    window.removeEventListener(eventName, localListener);
    localListener = null;
  }
  if (sharedChannel) {
    sharedChannel.close();
    sharedChannel = null;
  }
}

export function announceSessionChange(revalidate = true) {
  invalidateTestModeSession('session_change');
  const event = new CustomEvent(eventName, { detail: { revalidate } });
  invalidatedEvents.add(event);
  window.dispatchEvent(event);
  try {
    const channel = new BroadcastChannel(eventName);
    channel.postMessage({ source: source(), revalidate });
    channel.close();
  } catch {
    /* Focus revalidation still applies. */
  }
}

export function watchSessionChanges(changed: (revalidate: boolean) => void) {
  subscribers.add(changed);
  attachSharedTransport();
  return () => {
    subscribers.delete(changed);
    detachSharedTransportIfIdle();
  };
}
