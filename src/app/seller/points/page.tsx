import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SellerPointsSection } from '../_components/SellerSections';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';

export default async function Page() {
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const textInputEnabled = await isTextInputEnabledForSession(session);
  const voiceInputEnabled = textInputEnabled && await isVoiceInputEnabledForSession(session);
  return <Suspense><SellerPointsSection textInputEnabled={textInputEnabled} voiceInputEnabled={voiceInputEnabled} /></Suspense>;
}
