import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { OtpPurpose } from '../delivery/otp-delivery';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HKDF_SALT = Buffer.from('kaida-telegram-otp-envelope-salt-v1', 'utf8');
const HKDF_INFO = Buffer.from('kaida-telegram-otp-envelope-aes256gcm-v1', 'utf8');

export interface OtpEnvelopeContext {
  purpose: OtpPurpose;
  challengeId: string;
  phoneE164: string;
}

const MIN_HMAC_SECRET_BYTES = 32;

function envelopeKey(otpHmacSecret: Buffer): Buffer {
  if (!Buffer.isBuffer(otpHmacSecret) || otpHmacSecret.length < MIN_HMAC_SECRET_BYTES) {
    throw new Error(`OTP envelope requires an HMAC secret of at least ${MIN_HMAC_SECRET_BYTES} bytes`);
  }
  return Buffer.from(hkdfSync('sha256', otpHmacSecret, HKDF_SALT, HKDF_INFO, 32));
}

function envelopeAad(context: OtpEnvelopeContext): Buffer {
  return Buffer.from(`${context.purpose}\0${context.challengeId}\0${context.phoneE164}`, 'utf8');
}

export function encryptOtpEnvelope(
  otpHmacSecret: Buffer,
  context: OtpEnvelopeContext,
  code: string,
): string {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('OTP envelope requires a 6-digit code');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', envelopeKey(otpHmacSecret), iv);
  cipher.setAAD(envelopeAad(context));
  const ciphertext = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptOtpEnvelope(
  otpHmacSecret: Buffer,
  context: OtpEnvelopeContext,
  encoded: string,
): string {
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Invalid OTP envelope format');
  }
  const iv = Buffer.from(parts[1]!, 'base64');
  const authTag = Buffer.from(parts[2]!, 'base64');
  const ciphertext = Buffer.from(parts[3]!, 'base64');
  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES || ciphertext.length === 0) {
    throw new Error('Invalid OTP envelope payload');
  }
  const decipher = createDecipheriv('aes-256-gcm', envelopeKey(otpHmacSecret), iv);
  decipher.setAAD(envelopeAad(context));
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  if (!/^[0-9]{6}$/.test(plaintext)) {
    throw new Error('Decrypted OTP envelope is invalid');
  }
  return plaintext;
}

export function generateOpaqueLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

export function digestOpaqueLinkToken(rawToken: string): string {
  return createHash('sha256').update(`kaida-telegram-link-token-v1\0${rawToken}`, 'utf8').digest('hex');
}
