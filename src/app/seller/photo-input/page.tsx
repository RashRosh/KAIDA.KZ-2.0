import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { SellerPhotoInputScreen } from '../_components/SellerPhotoInput';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isPhotoInputEnabledForSession } from '@/modules/seller-photo-input/application/photo-input-access';

// seller-photo-input: the screen exists only for a seller who has photo input (and therefore text input).
export default async function Page() {
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!await isTextInputEnabledForSession(session) || !await isPhotoInputEnabledForSession(session)) notFound();
  return <Suspense><SellerPhotoInputScreen /></Suspense>;
}
