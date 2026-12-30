import { SELLER_INPUT_PRICE_AMOUNT_PATTERN } from '@/modules/seller-input/contracts/seller-change-set.contract';
import type { PriceUnit } from '@/modules/offers/price-unit/price-unit';
import type { MessageKey } from '@/i18n/keys';
import { priceUnitFromDraft, type PriceUnitDraft } from './PriceUnitField';

export type BatchAction = 'create_offer' | 'update_offer' | 'deactivate_offer' | 'activate_offer';
export type BatchMode = 'add' | 'manage';
export type BatchField = 'product' | 'offer' | 'price' | 'unit' | 'location';
export type BatchRowErrors = Partial<Record<BatchField, MessageKey>>;

export type BatchDraftRow = {
  key: number;
  action: BatchAction;
  offerId: string;
  productName: string;
  locationId: string;
  priceAmount: string;
  priceUnit: PriceUnitDraft;
  sellerComment: string;
  commentOpen: boolean;
};

export type BatchOfferSummary = {
  id: string;
  price: { amount: string } | null;
};

export type BatchValidationResult = {
  valid: boolean;
  rowErrors: Record<number, BatchRowErrors>;
  firstErrorKey: number | null;
  firstErrorField: BatchField | null;
};

export type BatchSubmitRequest =
  | {
      kind: 'single-create';
      endpoint: '/api/seller/change-sets';
      body: {
        productName: string;
        locationId: string;
        price: { amount: string; unit: PriceUnit | null };
        sellerComment: string;
      };
    }
  | {
      kind: 'single-manage';
      endpoint: string;
      body:
        | {
            action: 'update_offer';
            price: { amount: string; unit: PriceUnit | null };
            sellerComment: string;
          }
        | { action: 'deactivate_offer' | 'activate_offer' };
    }
  | {
      kind: 'batch';
      endpoint: '/api/seller/change-sets/batch';
      body: {
        items: Array<
          | {
              action: 'create_offer';
              productName: string;
              locationId: string;
              price: { amount: string; unit: PriceUnit | null };
              sellerComment: string;
            }
          | {
              action: 'update_offer';
              offerId: string;
              price: { amount: string; unit: PriceUnit | null };
              sellerComment: string;
            }
          | { action: 'deactivate_offer' | 'activate_offer'; offerId: string }
        >;
      };
    };

export type BatchServerErrorPayload = {
  code?: string;
  message?: string;
  itemIndex?: number;
};

export type BatchServerErrorResult = {
  bannerKey: MessageKey;
  rowErrors: Record<number, BatchRowErrors>;
  focusRowKey: number | null;
  focusField: BatchField | null;
};

export function normalizeBatchAmount(raw: string): string {
  return raw.replace(/[\s\u00a0]+/g, '').replace(',', '.').trim();
}

export function validateBatchRows(
  rows: readonly BatchDraftRow[],
  offers: readonly BatchOfferSummary[],
): BatchValidationResult {
  const rowErrors: Record<number, BatchRowErrors> = {};
  const seenOfferIds = new Set<string>();
  let firstErrorKey: number | null = null;
  let firstErrorField: BatchField | null = null;

  const record = (key: number, field: BatchField, messageKey: MessageKey) => {
    const existing = rowErrors[key] ?? {};
    if (!existing[field]) {
      existing[field] = messageKey;
      rowErrors[key] = existing;
    }
    if (firstErrorKey === null) {
      firstErrorKey = key;
      firstErrorField = field;
    }
  };

  for (const row of rows) {
    if (row.action === 'create_offer') {
      if (row.productName.trim() === '') {
        record(row.key, 'product', 'batch.rowProductRequired');
      }
      const normalized = normalizeBatchAmount(row.priceAmount);
      if (normalized === '') {
        record(row.key, 'price', 'batch.rowPriceRequired');
      } else if (!SELLER_INPUT_PRICE_AMOUNT_PATTERN.test(normalized)) {
        record(row.key, 'price', 'batch.rowPriceInvalid');
      }
      if (priceUnitFromDraft(row.priceUnit) === null) {
        record(row.key, 'unit', 'unit.customRequired');
      }
      if (row.locationId === '') {
        record(row.key, 'location', 'batch.rowLocationRequired');
      }
      continue;
    }

    if (row.offerId === '') {
      record(row.key, 'offer', 'batch.rowOfferRequired');
    } else if (seenOfferIds.has(row.offerId)) {
      record(row.key, 'offer', 'batch.rowOfferDuplicate');
    } else {
      seenOfferIds.add(row.offerId);
      if (row.action === 'activate_offer') {
        const offer = offers.find((candidate) => candidate.id === row.offerId);
        if (offer && offer.price === null) {
          record(row.key, 'offer', 'batch.activationPriceRequired');
        }
      }
    }

    if (row.action === 'update_offer') {
      const normalized = normalizeBatchAmount(row.priceAmount);
      if (normalized === '') {
        record(row.key, 'price', 'batch.rowPriceRequired');
      } else if (!SELLER_INPUT_PRICE_AMOUNT_PATTERN.test(normalized)) {
        record(row.key, 'price', 'batch.rowPriceInvalid');
      }
      if (priceUnitFromDraft(row.priceUnit) === null) {
        record(row.key, 'unit', 'unit.customRequired');
      }
    }
  }

  return {
    valid: firstErrorKey === null,
    rowErrors,
    firstErrorKey,
    firstErrorField,
  };
}

export function buildBatchSubmitRequest(rows: readonly BatchDraftRow[]): BatchSubmitRequest {
  if (rows.length === 1) {
    const row = rows[0]!;
    if (row.action === 'create_offer') {
      return {
        kind: 'single-create',
        endpoint: '/api/seller/change-sets',
        body: {
          productName: row.productName.trim(),
          locationId: row.locationId,
          price: {
            amount: normalizeBatchAmount(row.priceAmount),
            unit: priceUnitFromDraft(row.priceUnit)?.unit ?? null,
          },
          sellerComment: row.sellerComment,
        },
      };
    }

    if (row.action === 'update_offer') {
      return {
        kind: 'single-manage',
        endpoint: `/api/seller/offers/${row.offerId}/change-sets`,
        body: {
          action: 'update_offer',
          price: {
            amount: normalizeBatchAmount(row.priceAmount),
            unit: priceUnitFromDraft(row.priceUnit)?.unit ?? null,
          },
          sellerComment: row.sellerComment,
        },
      };
    }

    return {
      kind: 'single-manage',
      endpoint: `/api/seller/offers/${row.offerId}/change-sets`,
      body: { action: row.action },
    };
  }

  return {
    kind: 'batch',
    endpoint: '/api/seller/change-sets/batch',
    body: {
      items: rows.map((row) => {
        if (row.action === 'create_offer') {
          return {
            action: 'create_offer' as const,
            productName: row.productName.trim(),
            locationId: row.locationId,
            price: {
              amount: normalizeBatchAmount(row.priceAmount),
              unit: priceUnitFromDraft(row.priceUnit)?.unit ?? null,
            },
            sellerComment: row.sellerComment,
          };
        }
        if (row.action === 'update_offer') {
          return {
            action: 'update_offer' as const,
            offerId: row.offerId,
            price: {
              amount: normalizeBatchAmount(row.priceAmount),
              unit: priceUnitFromDraft(row.priceUnit)?.unit ?? null,
            },
            sellerComment: row.sellerComment,
          };
        }
        return { action: row.action, offerId: row.offerId };
      }),
    },
  };
}

export function mapBatchServerError(
  rows: readonly BatchDraftRow[],
  error: BatchServerErrorPayload | undefined,
): BatchServerErrorResult {
  const code = error?.code;
  const targetIndex = typeof error?.itemIndex === 'number' && error.itemIndex >= 0 && error.itemIndex < rows.length
    ? error.itemIndex
    : rows.length === 1
      ? 0
      : null;
  const targetRow = targetIndex !== null ? rows[targetIndex] ?? null : null;

  const rowErrors: Record<number, BatchRowErrors> = {};
  let bannerKey: MessageKey = 'batch.createError';
  let focusField: BatchField | null = null;

  switch (code) {
    case 'PRODUCT_NOT_FOUND':
      bannerKey = 'batch.errorProductNotFound';
      focusField = 'product';
      break;
    case 'PRODUCT_AMBIGUOUS':
      bannerKey = 'batch.errorProductAmbiguous';
      focusField = 'product';
      break;
    case 'LOCATION_NOT_FOUND':
      bannerKey = 'batch.rowLocationRequired';
      focusField = 'location';
      break;
    case 'OFFER_NOT_FOUND':
      bannerKey = 'batch.errorOfferNotFound';
      focusField = 'offer';
      break;
    case 'OFFER_UPDATE_NO_CHANGES':
      bannerKey = 'batch.errorNoChanges';
      focusField = 'price';
      break;
    case 'OFFER_ALREADY_INACTIVE':
      bannerKey = 'batch.errorAlreadyInactive';
      focusField = 'offer';
      break;
    case 'OFFER_PRICE_REQUIRED':
      bannerKey = 'batch.activationPriceRequired';
      focusField = 'offer';
      break;
    case 'BATCH_OFFER_CONFLICT':
      bannerKey = 'batch.rowOfferDuplicate';
      focusField = 'offer';
      break;
    case 'OFFER_CHANGED':
      bannerKey = 'batch.errorOfferChanged';
      focusField = 'offer';
      break;
    default:
      bannerKey = 'batch.createError';
      break;
  }

  if (targetRow && focusField) {
    rowErrors[targetRow.key] = { [focusField]: bannerKey };
  }

  return {
    bannerKey,
    rowErrors,
    focusRowKey: targetRow && focusField ? targetRow.key : null,
    focusField: targetRow && focusField ? focusField : null,
  };
}
