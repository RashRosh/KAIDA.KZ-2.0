export const SELLER_FEEDBACK_PERIOD_DAYS = 7;

export type SellerFeedbackContacts = {
  total: number;
  phone: number;
  whatsapp: number;
  telegram: number;
};

export type SellerFeedbackPointSummary = {
  locationId: string;
  locationName: string;
  routes: number;
  contacts: SellerFeedbackContacts;
  matched: number;
  problems: number;
};

export type SellerFeedbackSummary = {
  periodDays: number;
  generatedAt: string;
  trackingActive: boolean;
  points: SellerFeedbackPointSummary[];
};
