import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SellerPointProducts } from '../../../_components/SellerPointProducts';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';
import { isPhotoInputEnabledForSession } from '@/modules/seller-photo-input/application/photo-input-access';

// seller-ai-text-real-parser §21: the products of one trading point (seller workspace only, never public).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const textInputEnabled = await isTextInputEnabledForSession(session);
  const voiceInputEnabled = textInputEnabled && await isVoiceInputEnabledForSession(session);
  const photoInputEnabled = textInputEnabled && await isPhotoInputEnabledForSession(session);
  return <Suspense><SellerPointProducts pointId={id} textInputEnabled={textInputEnabled} voiceInputEnabled={voiceInputEnabled} photoInputEnabled={photoInputEnabled} /></Suspense>;
}
