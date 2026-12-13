import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { SellerVoiceInputScreen } from '../_components/SellerVoiceInput';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';

// seller-voice-input: the screen exists only for a seller who has voice input (and therefore text input).
export default async function Page() {
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!await isTextInputEnabledForSession(session) || !await isVoiceInputEnabledForSession(session)) notFound();
  return <Suspense><SellerVoiceInputScreen /></Suspense>;
}
