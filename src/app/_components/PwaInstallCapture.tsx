'use client';

import { useEffect } from 'react';
import { initPwaInstallCapture } from './pwa-install';

// Captures Chromium's `beforeinstallprompt` / `appinstalled` from the initial route so navigating to «Ещё»
// still sees the deferred install prompt. Renders nothing and never requests notification permissions.
export function PwaInstallCapture() {
  useEffect(() => initPwaInstallCapture(), []);
  return null;
}
