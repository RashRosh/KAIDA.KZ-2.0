import { cookies } from 'next/headers';
import { connection } from 'next/server';
import './kaida.css';
import './kaida-app.css';
import { SellerI18nProvider } from '@/i18n/SellerI18nProvider';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { isPhotoInputEnabledForSession } from '@/modules/seller-photo-input/application/photo-input-access';
import { isTextInputEnabledForSession } from '@/modules/seller-text-input/application/text-input-access';
import { isVoiceInputEnabledForSession } from '@/modules/seller-voice-input/application/voice-input-access';
import { SellerNavProvider } from './_kaida/SellerNavContext';
import frame from './_kaida/seller-screen.module.css';

// Shared legacy runtime support; new visual authority is docs/product/DESIGN_BASELINE.md, migrated per slice.
// Existing stylesheet/icons/fonts remain until their surface migrates. No language screen intercepts a route
// (stage 6B): the language is the saved choice, else the browser's, else Russian.
// E1 (design-seller-showcase): the new design frame (tokens, top bar, bottom navigation) is scoped to /seller/** here.
// O-PERF-I18N: the Seller-only texts load here, on top of the buyer ones from the root layout.
export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const textInputEnabled = await isTextInputEnabledForSession(session);
  const voiceInputEnabled = textInputEnabled && await isVoiceInputEnabledForSession(session);
  const photoInputEnabled = textInputEnabled && await isPhotoInputEnabledForSession(session);
  return (
    <div className={frame.screen}>
      <SellerI18nProvider>
        <SellerNavProvider flags={{ textInputEnabled, voiceInputEnabled, photoInputEnabled }}>
          {children}
        </SellerNavProvider>
      </SellerI18nProvider>
    </div>
  );
}
