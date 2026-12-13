import { resolveCurrentUser } from '../../identity/application/resolve-current-user';
import { isSellerPhotoInputEnabledFor, readSellerPhotoInputMode } from './photo-config';

export { isPhotoInputAvailableForPhone } from './photo-config';

// Server pages: is «Сфотографировать прайс» shown to the user of this session? Any failure hides it; manual entry,
// text and voice input are unaffected (PROJECT_RULES §10.1).
export async function isPhotoInputEnabledForSession(sessionToken: string | undefined): Promise<boolean> {
  if (readSellerPhotoInputMode() === 'off' || !sessionToken) return false;
  const user = await resolveCurrentUser(sessionToken).catch(() => null);
  return isSellerPhotoInputEnabledFor(user);
}
