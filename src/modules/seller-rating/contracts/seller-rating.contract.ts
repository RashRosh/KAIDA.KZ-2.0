import { z } from 'zod';
import type { ProblemReason } from '../../moderation/contracts/visit-outcome.contract';
import type { SellerRating } from '../domain/seller-rating';

export type { SellerRating };

export type BuyerSellerRating = Pick<SellerRating, 'shown' | 'sharePercent' | 'count'>;

export function toBuyerSellerRating({ shown, sharePercent, count }: SellerRating): BuyerSellerRating {
  return { shown, sharePercent, count };
}

export const sellerReplySchema = z.object({
  reply: z.enum(['fixed', 'disagree']),
  comment: z.string().trim().max(300).default(''),
}).strict();
export type SellerReplyInput = z.infer<typeof sellerReplySchema>;

// Seller view of one complaint: no buyer identity, phone, hash or buyer comment (§3.4).
export type SellerComplaint = {
  id: string;
  cardId: string | null;
  at: string;
  reason: ProblemReason;
  title: string;
  locationName: string | null;
  deadline: string;
  state: 'awaiting' | 'replied' | 'expired';
  reply: { kind: 'fixed' | 'disagree'; at: string } | null;
  // «Не согласен» and no operator decision yet
  awaitingOperator: boolean;
  // «Не согласен» settled without the operator (PO 10.12): not counted
  autoRejected: boolean;
  counted: boolean;
};
// checkCards: counted complaints in 30 days from the threshold of 3 (PO 10.12: the seller is asked to check the cards).
export type SellerComplaintsView = { rating: SellerRating; complaints: SellerComplaint[]; awaitingCount: number; checkCards: number | null };

export const resolveRatingFlagSchema = z.object({
  sellerId: z.uuid(),
  kind: z.enum(['burst', 'new_accounts', 'complaints']),
  resolution: z.enum(['count', 'exclude', 'reviewed']),
  rationale: z.string().trim().max(300).default(''),
}).strict()
  .refine((v) => (v.kind === 'complaints') === (v.resolution === 'reviewed'))
  .refine((v) => v.resolution !== 'exclude' || v.rationale.length > 0);
export type ResolveRatingFlag = z.infer<typeof resolveRatingFlagSchema>;

export const excludeAnswerSchema = z.object({ rationale: z.string().trim().min(1).max(300) }).strict();

export type OperatorHeldAnswer = { id: string; at: string; outcome: 'matched' | 'problem'; serverVisitSignal: boolean; newAccount: boolean };
export type OperatorRatingFlag = {
  sellerId: string;
  sellerName: string;
  kind: 'burst' | 'new_accounts' | 'complaints';
  at: string;
  complaints: number;
  held: OperatorHeldAnswer[];
  rating: SellerRating;
};

export class SellerRatingError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'REPLY_CLOSED' | 'ALREADY_REPLIED' | 'NOT_COUNTABLE' | 'ALREADY_EXCLUDED' | 'FLAG_NOT_OPEN', readonly status: number) { super(code); }
}
