import { connection } from 'next/server';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { getSupportWhatsappFromEnv } from '@/modules/legal/support-whatsapp';
import { BuyerMore } from './BuyerMore';

// buyer-screens-mockup + pilot-legal-support-copy: buyer «Ещё» — sign-in / sign-out, language,
// seller cabinet, help, legal documents and optional Telegram/WhatsApp support (read per request).
export default async function BuyerMorePage() {
  await connection();
  return <BuyerMore supportTelegram={getSupportTelegramFromEnv()} supportWhatsapp={getSupportWhatsappFromEnv()} />;
}
