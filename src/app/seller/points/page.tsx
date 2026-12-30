import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SellerPointsSection } from '../_components/SellerSections';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';
import { isPhotoInputEnabledForSession } from '@/modules/seller-photo-input/application/photo-input-access';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';
import { getSupportWhatsappFromEnv } from '@/modules/legal/support-whatsapp';

export default async function Page() {
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const textInputEnabled = await isTextInputEnabledForSession(session);
  const voiceInputEnabled = textInputEnabled && await isVoiceInputEnabledForSession(session);
  const photoInputEnabled = textInputEnabled && await isPhotoInputEnabledForSession(session);
  return <Suspense><SellerPointsSection textInputEnabled={textInputEnabled} voiceInputEnabled={voiceInputEnabled} photoInputEnabled={photoInputEnabled} supportTelegram={getSupportTelegramFromEnv()} supportWhatsapp={getSupportWhatsappFromEnv()} /></Suspense>;
}
