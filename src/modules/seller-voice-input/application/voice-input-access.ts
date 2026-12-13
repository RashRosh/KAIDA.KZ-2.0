import { resolveCurrentUser } from '../../identity/application/resolve-current-user';
import { isSellerVoiceInputEnabledFor, readSellerVoiceInputMode } from './voice-config';

// Server pages: is «Надиктовать товары» shown to the user of this session? Any failure hides it; manual entry and
// text input are unaffected (PROJECT_RULES §10.1).
export async function isVoiceInputEnabledForSession(sessionToken: string | undefined): Promise<boolean> {
  if (readSellerVoiceInputMode() === 'off' || !sessionToken) return false;
  const user = await resolveCurrentUser(sessionToken).catch(() => null);
  return isSellerVoiceInputEnabledFor(user);
}
