import { z } from 'zod';

// buyer-action-events §3.3: the body of one tap. Strict: unknown fields are refused. A route has no channel; a contact must name one.
export const BUYER_ACTION_CHANNELS = ['phone', 'whatsapp', 'telegram'] as const;
export const BUYER_ACTION_SURFACES = ['search', 'offer'] as const;

export type BuyerActionChannel = (typeof BUYER_ACTION_CHANNELS)[number];
export type BuyerActionSurface = (typeof BUYER_ACTION_SURFACES)[number];

export const buyerActionEventSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('route'), surface: z.enum(BUYER_ACTION_SURFACES) }),
  z.strictObject({ action: z.literal('contact'), channel: z.enum(BUYER_ACTION_CHANNELS), surface: z.enum(BUYER_ACTION_SURFACES) }),
]);

export type BuyerActionEvent = z.infer<typeof buyerActionEventSchema>;
