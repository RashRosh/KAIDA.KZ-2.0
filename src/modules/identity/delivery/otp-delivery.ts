import type { Locale } from '../../../i18n/config';

export type OtpPurpose = 'login' | 'point_contact';
export type OtpChannel = 'sms' | 'telegram';

export interface OtpDeliveryInput {
  challengeId: string;
  phoneE164: string;
  code: string;
  expiresAt: Date;
  purpose?: OtpPurpose;
  locale?: Locale;
}

export interface OtpDelivery<Receipt> {
  deliver(input: OtpDeliveryInput): Promise<Receipt>;
}

export interface TestOtpDeliveryReceipt {
  mode: 'test';
  code: string;
}

export interface SmsOtpSentReceipt {
  mode: 'sms';
  status: 'sent';
}

export interface TelegramOtpSentReceipt {
  mode: 'telegram';
  status: 'sent';
  botUsername: string;
}

export interface TelegramOtpLinkRequiredReceipt {
  mode: 'telegram';
  status: 'link_required';
  botUsername: string;
  botUrl: string;
}

export type TelegramOtpDeliveryReceipt =
  | TelegramOtpSentReceipt
  | TelegramOtpLinkRequiredReceipt;

export type OtpDeliveryReceipt =
  | TestOtpDeliveryReceipt
  | SmsOtpSentReceipt
  | TelegramOtpDeliveryReceipt;

export interface OtpChannelsCapabilities {
  primary: 'sms' | 'telegram' | 'test';
  fallback: 'telegram' | null;
}

export const testOtpDelivery: OtpDelivery<TestOtpDeliveryReceipt> = {
  async deliver({ code }) {
    return { mode: 'test', code };
  },
};
