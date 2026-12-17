import type { BuyerKey } from './dictionaries/buyer.ru';
import type { SellerKey } from './dictionaries/seller.ru';

// O-PERF-I18N: the key types only (no texts). Buyer screens and src/app/_components may use BuyerKey only, so a Seller
// key in a buyer component is a typecheck error; the Seller cabinet uses MessageKey (buyer + seller).
export type { BuyerKey, SellerKey };
export type MessageKey = BuyerKey | SellerKey;
