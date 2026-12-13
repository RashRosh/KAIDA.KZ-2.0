import { getDatabase, type Database } from '../../../db/client';
import { rankSuggestions, type ProductSuggestion } from '../../catalog/application/rank-suggestions';
import {
  findCatalogProductById,
  findCatalogSuggestionCandidates,
  findProductCandidatesByNormalizedTerm,
  insertOperatorProduct,
  listProductCategories,
  productCategoryExists,
} from '../../catalog/infrastructure/products.repository';
import { queryWords } from '../../offers/title/offer-title';
import { OperatorCardNotFoundError, type OperatorCardView } from '../contracts/moderation.contract';
import {
  CATALOG_SEARCH_LIMIT,
  CatalogCategoryNotFoundError,
  CatalogProductNotFoundError,
  DuplicateCatalogProductError,
  type CatalogCategoryView,
  type CatalogProductCreated,
  type CatalogProductCreateInput,
} from '../contracts/operator-catalog.contract';
import { lockCards } from '../infrastructure/card-lock';
import {
  deleteCatalogDismissal,
  findCardCatalogLink,
  insertCatalogAudit,
  insertCatalogDismissal,
  setCardProduct,
} from '../infrastructure/operator-catalog.repository';
import { loadOperatorCard } from './operator-post-check';

// operator-free-title-catalog: the operator's catalog decisions on a card. Callers have already checked that the user
// is an operator. Every card change takes the card lock first (card-lock.ts) and writes one audit row when it changes
// something; a repeated action is a no-op.

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export async function listCatalogCategories(dependencies: { database?: Database } = {}): Promise<CatalogCategoryView[]> {
  return listProductCategories(dependencies.database ?? getDatabase());
}

// The same word-prefix eligibility and ranking as the Seller's catalog suggestions, in Russian, up to 10.
export async function searchCatalogProducts(query: string, dependencies: { database?: Database } = {}): Promise<ProductSuggestion[]> {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const database = dependencies.database ?? getDatabase();
  return rankSuggestions(await findCatalogSuggestionCandidates(database, words, 'ru'), words, CATALOG_SEARCH_LIMIT);
}

async function linkInside(tx: Tx, operatorUserId: string, cardId: string, productId: string) {
  await lockCards(tx, [cardId]);
  const current = await findCardCatalogLink(tx, cardId);
  if (!current) throw new OperatorCardNotFoundError();
  const undismissed = await deleteCatalogDismissal(tx, cardId);
  if (current.productId === productId) return;
  const offers = await setCardProduct(tx, cardId, productId);
  await insertCatalogAudit(tx, {
    operatorUserId, action: 'link_card', cardId, productId,
    details: { previousProductId: current.productId, offers, undismissed },
  });
}

export async function linkCardToCatalog(
  operatorUserId: string,
  cardId: string,
  productId: string,
  dependencies: { database?: Database } = {},
): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  await database.transaction(async (tx) => {
    if (!await findCatalogProductById(tx, productId)) throw new CatalogProductNotFoundError();
    await linkInside(tx, operatorUserId, cardId, productId);
  });
  return loadOperatorCard(cardId, { database });
}

export async function unlinkCardFromCatalog(operatorUserId: string, cardId: string, dependencies: { database?: Database } = {}): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  await database.transaction(async (tx) => {
    await lockCards(tx, [cardId]);
    const current = await findCardCatalogLink(tx, cardId);
    if (!current) throw new OperatorCardNotFoundError();
    if (current.productId === null) return;
    const offers = await setCardProduct(tx, cardId, null);
    await insertCatalogAudit(tx, { operatorUserId, action: 'unlink_card', cardId, productId: current.productId, details: { offers } });
  });
  return loadOperatorCard(cardId, { database });
}

export async function dismissCardCatalog(operatorUserId: string, cardId: string, dependencies: { database?: Database } = {}): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  await database.transaction(async (tx) => {
    await lockCards(tx, [cardId]);
    if (!await findCardCatalogLink(tx, cardId)) throw new OperatorCardNotFoundError();
    if (await insertCatalogDismissal(tx, cardId, operatorUserId)) {
      await insertCatalogAudit(tx, { operatorUserId, action: 'dismiss_card', cardId, productId: null, details: null });
    }
  });
  return loadOperatorCard(cardId, { database });
}

export async function undismissCardCatalog(operatorUserId: string, cardId: string, dependencies: { database?: Database } = {}): Promise<OperatorCardView> {
  const database = dependencies.database ?? getDatabase();
  await database.transaction(async (tx) => {
    await lockCards(tx, [cardId]);
    if (!await findCardCatalogLink(tx, cardId)) throw new OperatorCardNotFoundError();
    if (await deleteCatalogDismissal(tx, cardId)) {
      await insertCatalogAudit(tx, { operatorUserId, action: 'undismiss_card', cardId, productId: null, details: null });
    }
  });
  return loadOperatorCard(cardId, { database });
}

function isProductNameUniqueViolation(error: unknown): boolean {
  for (let candidate = error; candidate && typeof candidate === 'object'; candidate = (candidate as { cause?: unknown }).cause) {
    const { code, constraint } = candidate as { code?: unknown; constraint?: unknown };
    if (code === '23505' && (constraint === 'products_name_normalized_unique' || constraint === 'products_name_unique')) return true;
  }
  return false;
}

async function existingProduct(database: Pick<Database, 'select'>, nameRu: string) {
  const candidates = await findProductCandidatesByNormalizedTerm(database, nameRu);
  return candidates[0] ?? null;
}

// A new catalog Product from a free-title card (PO decision «А»: RU required, KK optional). A Russian name that already
// names a Product — canonical, localized or alias, by S6 normalization — is refused with that Product, so the operator
// can link to it instead.
export async function createCatalogProduct(
  operatorUserId: string,
  input: CatalogProductCreateInput,
  dependencies: { database?: Database } = {},
): Promise<{ product: CatalogProductCreated; card?: OperatorCardView }> {
  const database = dependencies.database ?? getDatabase();
  let productId: string;
  try {
    productId = await database.transaction(async (tx) => {
      if (!await productCategoryExists(tx, input.categoryCode)) throw new CatalogCategoryNotFoundError();
      const duplicate = await existingProduct(tx, input.nameRu);
      if (duplicate) throw new DuplicateCatalogProductError(duplicate);
      if (input.linkCardId !== null) {
        await lockCards(tx, [input.linkCardId]);
        if (!await findCardCatalogLink(tx, input.linkCardId)) throw new OperatorCardNotFoundError();
      }
      const product = await insertOperatorProduct(tx, input);
      await insertCatalogAudit(tx, {
        operatorUserId, action: 'create_product', cardId: input.linkCardId, productId: product.id,
        details: { nameRu: input.nameRu, nameKk: input.nameKk, categoryCode: input.categoryCode, aliases: input.aliases },
      });
      if (input.linkCardId !== null) await linkInside(tx, operatorUserId, input.linkCardId, product.id);
      return product.id;
    });
  } catch (error) {
    if (isProductNameUniqueViolation(error)) {
      const duplicate = await existingProduct(database, input.nameRu);
      if (duplicate) throw new DuplicateCatalogProductError(duplicate);
    }
    throw error;
  }
  const product = { id: productId, nameRu: input.nameRu, nameKk: input.nameKk, categoryCode: input.categoryCode };
  if (input.linkCardId === null) return { product };
  return { product, card: await loadOperatorCard(input.linkCardId, { database }) };
}
