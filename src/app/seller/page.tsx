import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SellerShowcase } from './_components/SellerShowcase';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isSellerCommentTranslationEnabled } from '@/modules/offers/translation/seller-comment-translation.config';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';
import { isPhotoInputEnabledForSession } from '@/modules/seller-photo-input/application/photo-input-access';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { getSupportTelegramFromEnv } from '@/modules/legal/support-telegram';

export default async function Page() {
  // The translation switch is read per request, not at build time.
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const textInputEnabled = await isTextInputEnabledForSession(session);
  const voiceInputEnabled = textInputEnabled && await isVoiceInputEnabledForSession(session);
  const photoInputEnabled = textInputEnabled && await isPhotoInputEnabledForSession(session);
  return (
    <Suspense>
      <SellerShowcase
        commentTranslationEnabled={isSellerCommentTranslationEnabled()}
        textInputEnabled={textInputEnabled}
        voiceInputEnabled={voiceInputEnabled}
        photoInputEnabled={photoInputEnabled}
        complaintsEnabled={reportsEnabled()}
        supportTelegram={getSupportTelegramFromEnv()}
      />
    </Suspense>
  );
}
