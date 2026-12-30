import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getRequestLocale } from '@/i18n/server';
import { getLegalDocument } from '@/modules/legal/legal-documents';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { getSupportWhatsappFromEnv } from '@/modules/legal/support-whatsapp';
import { LegalDocumentPage } from '../_legal/LegalDocumentPage';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  const doc = getLegalDocument('privacy', locale);
  return {
    title: doc.metaTitle,
    description: doc.metaDescription,
    robots: { index: false, follow: false },
  };
}

export default async function PrivacyPage() {
  await connection();
  const locale = await getRequestLocale();
  return (
    <LegalDocumentPage
      document={getLegalDocument('privacy', locale)}
      supportTelegram={getSupportTelegramFromEnv()}
      supportWhatsapp={getSupportWhatsappFromEnv()}
    />
  );
}
