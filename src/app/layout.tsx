import type { Metadata, Viewport } from 'next';
import 'medeo-font/sans.css';
import { I18nProvider } from '@/i18n/I18nProvider';
import { messages } from '@/i18n/messages';
import { getRequestLocale } from '@/i18n/server';
import { PwaInstallCapture } from './_components/PwaInstallCapture';
import './globals.css';

export const viewport: Viewport = {
  themeColor: '#9900CC',
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  return {
    title: messages[locale]['meta.title'],
    description: messages[locale]['meta.description'],
    applicationName: 'KAIDA',
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      statusBarStyle: 'default',
      title: 'KAIDA',
    },
    other: {
      'apple-mobile-web-app-capable': 'yes',
    },
    icons: {
      icon: [
        { url: '/icons/icon.svg', type: 'image/svg+xml' },
        { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      ],
      apple: [
        { url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      ],
    },
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getRequestLocale();
  return (
    <html lang={locale}>
      <body>
        <PwaInstallCapture />
        <I18nProvider initialLocale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
