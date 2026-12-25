import { pathToFileURL } from 'node:url';
import webpush from 'web-push';

export type VapidKeyPair = {
  publicKey: string;
  privateKey: string;
};

export function generateVapidKeyPair(): VapidKeyPair {
  const keys = webpush.generateVAPIDKeys();
  return {
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
  };
}

export function formatVapidEnvBlock(
  keys: VapidKeyPair,
  subject: string = 'mailto:propenza@gmail.com',
): string {
  return [
    '# Copy these lines into /etc/kaida/pilot.env (chmod 600) and never commit:',
    `WEB_PUSH_VAPID_PUBLIC_KEY=${keys.publicKey}`,
    `WEB_PUSH_VAPID_PRIVATE_KEY=${keys.privateKey}`,
    `WEB_PUSH_SUBJECT=${subject}`,
  ].join('\n');
}

const isMain =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const subject = (process.env.WEB_PUSH_SUBJECT ?? '').trim() || 'mailto:propenza@gmail.com';
  const keys = generateVapidKeyPair();
  console.log(formatVapidEnvBlock(keys, subject));
}
