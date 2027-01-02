import { createHash } from 'node:crypto';
import type { LocationType } from '../locations/contracts/location.contract';
import { templateOpeningHours, type OpeningHours } from '../locations/hours/opening-hours';
import type { OfferStatus } from '../offers/db/offers.table';
import type { PackUnit } from '../offers/pack/pack';
import type { PriceUnitCode } from '../offers/price-unit/price-unit';
import { OFFER_TITLE_MAX_LENGTH } from '../offers/title/offer-title';
import type { WholesaleContainer } from '../offers/wholesale/wholesale';

export const DEFAULT_TEST_SEED_BATCH_ID = 'astap-food-test-v1';
export const TEST_BATCH_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,63}$/;
export const TEST_TITLE_SUFFIX_PATTERN = /\sтест$/u;
export const EXACT_SYNTHETIC_CARD_COUNT = 20;
export const EXACT_SYNTHETIC_OFFER_COUNT = 21;

// Reserved non-KZ ITU test number: valid E.164 for users.phone_e164 CHECK,
// rejected by normalizeKzPhone (impossible to log in via OTP), removed cleanly on batch rollback.
export const SYNTHETIC_OWNER_PHONE_E164 = '+99900000001';

export type SyntheticFoodCategory =
  | 'dairy'
  | 'meat'
  | 'produce'
  | 'bakery'
  | 'grains'
  | 'honey_beverages'
  | 'fish'
  | 'nuts_sweets'
  | 'oils_sauces'
  | 'eggs_spices';

export interface SyntheticSellerSpec {
  key: string;
  displayName: string;
}

export interface SyntheticLocationSpec {
  key: string;
  sellerKey: string;
  name: string;
  type: LocationType;
  addressText: string;
  latitude: number | null;
  longitude: number | null;
  openingHours: OpeningHours;
}

export interface SyntheticOfferSpec {
  key: string;
  // Offers sharing the same cardKey share one card_id (multi-point shared card).
  cardKey: string;
  sellerKey: string;
  locationKey: string;
  category: SyntheticFoodCategory;
  title: string;
  priceAmount: string | null;
  priceOwn?: boolean;
  priceUnitCode: PriceUnitCode;
  priceUnitValue: string | null;
  packAmount: string | null;
  packUnit: PackUnit | null;
  wholesalePriceAmount: string | null;
  wholesaleBatchCount: number | null;
  wholesaleContainer: WholesaleContainer | null;
  wholesaleContainerText: string | null;
  wholesalePerContainer: string | null;
  sellerComment: string | null;
  status: OfferStatus;
  ageMinutes: number;
  operatorRemoved?: boolean;
  photoAssetPaths: readonly string[];
}

const DEMO_HONEY = 'public/kaida/welcome-demo-honey.webp';
const DEMO_0 = 'public/kaida/welcome-flight/0.webp';
const DEMO_1 = 'public/kaida/welcome-flight/1.webp';
const DEMO_2 = 'public/kaida/welcome-flight/2.webp';
const DEMO_3 = 'public/kaida/welcome-flight/3.webp';
const DEMO_4 = 'public/kaida/welcome-flight/4.webp';
const DEMO_5 = 'public/kaida/welcome-flight/5.webp';
const DEMO_6 = 'public/kaida/welcome-flight/6.webp';
const DEMO_7 = 'public/kaida/welcome-flight/7.webp';
const DEMO_8 = 'public/kaida/welcome-flight/8.webp';
const DEMO_9 = 'public/kaida/welcome-flight/9.webp';

export const SYNTHETIC_FOOD_SELLERS: readonly SyntheticSellerSpec[] = [
  { key: 'seller-dairy-single', displayName: 'Тестовый стенд · Молочная лавка' },
  { key: 'seller-market-multi', displayName: 'Тестовый стенд · Бакалея и овощи' },
  { key: 'seller-farm-pavilion', displayName: 'Тестовый стенд · Фермерский ряд' },
  { key: 'seller-home-bakery', displayName: 'Тестовый стенд · Домашняя выпечка' },
] as const;

const defaultHours = templateOpeningHours();

export const SYNTHETIC_FOOD_LOCATIONS: readonly SyntheticLocationSpec[] = [
  // Single-point seller (1 point)
  {
    key: 'loc-dairy-shop',
    sellerKey: 'seller-dairy-single',
    name: 'Тестовый магазин «Молочный ряд»',
    type: 'shop',
    addressText: 'Тестовый стенд, Алматы, демо-квартал А, точка 1',
    latitude: 43.2565,
    longitude: 76.9285,
    openingHours: defaultHours,
  },
  // Multi-point seller (2 points, with multi-point shared card)
  {
    key: 'loc-market-north',
    sellerKey: 'seller-market-multi',
    name: 'Тестовый павильон «Северный»',
    type: 'pavilion',
    addressText: 'Тестовый стенд, Алматы, демо-рынок Северный, пав. 12',
    latitude: 43.2612,
    longitude: 76.9421,
    openingHours: defaultHours,
  },
  {
    key: 'loc-market-south',
    sellerKey: 'seller-market-multi',
    name: 'Тестовый павильон «Южный»',
    type: 'pavilion',
    addressText: 'Тестовый стенд, Алматы, демо-рынок Южный, пав. 7',
    latitude: 43.2389,
    longitude: 76.9154,
    openingHours: defaultHours,
  },
  // Third seller (2 public points: market + shop)
  {
    key: 'loc-farm-market',
    sellerKey: 'seller-farm-pavilion',
    name: 'Тестовый рынок «Фермерский»',
    type: 'market',
    addressText: 'Тестовый стенд, Алматы, демо-ряд Фермерский, место 4',
    latitude: 43.2478,
    longitude: 76.9512,
    openingHours: defaultHours,
  },
  {
    key: 'loc-farm-shop',
    sellerKey: 'seller-farm-pavilion',
    name: 'Тестовая лавка «Степной вкус»',
    type: 'shop',
    addressText: 'Тестовый стенд, Алматы, демо-квартал Б, точка 3',
    latitude: 43.2435,
    longitude: 76.9337,
    openingHours: defaultHours,
  },
  // Fourth seller: private home point strictly without coordinates and without public contacts
  {
    key: 'loc-home-private',
    sellerKey: 'seller-home-bakery',
    name: 'Тестовая домашняя кухня (самовывоз)',
    type: 'home',
    addressText: 'Тестовый стенд, район самовывоза (без точных координат)',
    latitude: null,
    longitude: null,
    openingHours: defaultHours,
  },
] as const;

export const SYNTHETIC_FOOD_OFFERS: readonly SyntheticOfferSpec[] = [
  // 1. Dairy — fresh (15 min), liter, 2 photos
  {
    key: 'offer-01-milk',
    cardKey: 'card-01-milk',
    sellerKey: 'seller-dairy-single',
    locationKey: 'loc-dairy-shop',
    category: 'dairy',
    title: 'Молоко фермерское цельное 3.2% тест',
    priceAmount: '580',
    priceUnitCode: 'liter',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: утренний разлив, без консервантов.',
    status: 'active',
    ageMinutes: 15,
    photoAssetPaths: [DEMO_0, DEMO_1],
  },
  // 2. Dairy — fresh (40 min), package + packAmount/packUnit, 1 photo
  {
    key: 'offer-02-tvorog',
    cardKey: 'card-02-tvorog',
    sellerKey: 'seller-dairy-single',
    locationKey: 'loc-dairy-shop',
    category: 'dairy',
    title: 'Творог домашний рассыпчатый 5% тест',
    priceAmount: '1150',
    priceUnitCode: 'package',
    priceUnitValue: null,
    packAmount: '500',
    packUnit: 'g',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: фасовка по 500 г в контейнере.',
    status: 'active',
    ageMinutes: 40,
    photoAssetPaths: [DEMO_2],
  },
  // 3. Dairy — ageing (60h), kg, 0 photos
  {
    key: 'offer-03-kurt',
    cardKey: 'card-03-kurt',
    sellerKey: 'seller-dairy-single',
    locationKey: 'loc-dairy-shop',
    category: 'dairy',
    title: 'Курт классический солёный домашний тест',
    priceAmount: '3200',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: сушка естественная.',
    status: 'active',
    ageMinutes: 60 * 60,
    photoAssetPaths: [],
  },
  // 4. Produce — multi-point shared card (point A: North), retail + wholesale, 3 photos
  {
    key: 'offer-04-apples-north',
    cardKey: 'card-04-apples-shared',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-north',
    category: 'produce',
    title: 'Яблоки апорт отборные сладкие тест',
    priceAmount: '1200',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '950',
    wholesaleBatchCount: 2,
    wholesaleContainer: 'box',
    wholesaleContainerText: null,
    wholesalePerContainer: '10',
    sellerComment: 'Тестовая позиция: общая карточка в двух павильонах.',
    status: 'active',
    ageMinutes: 25,
    photoAssetPaths: [DEMO_3, DEMO_4, DEMO_5],
  },
  // 5. Produce — multi-point shared card (point B: South), same cardKey, own price, 3 photos
  {
    key: 'offer-05-apples-south',
    cardKey: 'card-04-apples-shared',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-south',
    category: 'produce',
    title: 'Яблоки апорт отборные сладкие тест',
    priceAmount: '1150',
    priceOwn: true,
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '950',
    wholesaleBatchCount: 2,
    wholesaleContainer: 'box',
    wholesaleContainerText: null,
    wholesalePerContainer: '10',
    sellerComment: 'Тестовая позиция: общая карточка в двух павильонах.',
    status: 'active',
    ageMinutes: 25,
    photoAssetPaths: [DEMO_3, DEMO_4, DEMO_5],
  },
  // 6. Produce — wholesale-only (ОПТ), bag, 1 photo
  {
    key: 'offer-06-potato-opt',
    cardKey: 'card-06-potato-opt',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-north',
    category: 'produce',
    title: 'Картофель столовый крупный мытый тест',
    priceAmount: null,
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '190',
    wholesaleBatchCount: 3,
    wholesaleContainer: 'bag',
    wholesaleContainerText: null,
    wholesalePerContainer: '25',
    sellerComment: 'Тестовая позиция: только оптом мешками по 25 кг.',
    status: 'active',
    ageMinutes: 90,
    photoAssetPaths: [DEMO_6],
  },
  // 7. Produce — unit 'other' (пучок), fresh 10 min, 1 photo
  {
    key: 'offer-07-greens',
    cardKey: 'card-07-greens',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-south',
    category: 'produce',
    title: 'Укроп и кинза свежая с грядки тест',
    priceAmount: '250',
    priceUnitCode: 'other',
    priceUnitValue: 'пучок',
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: сбор сегодняшнего утра.',
    status: 'active',
    ageMinutes: 10,
    photoAssetPaths: [DEMO_7],
  },
  // 8. Grains — long title (75 chars ending with " тест"), retail + wholesale, 2 photos
  {
    key: 'offer-08-rice-long',
    cardKey: 'card-08-rice-long',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-north',
    category: 'grains',
    title: 'Рис лазер отборный длиннозёрный высшего сорта для праздничного плова тест',
    priceAmount: '1380',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '1190',
    wholesaleBatchCount: 1,
    wholesaleContainer: 'bag',
    wholesaleContainerText: null,
    wholesalePerContainer: '25',
    sellerComment: 'Тестовая позиция: длинное название для проверки переносов в UI.',
    status: 'active',
    ageMinutes: 180,
    photoAssetPaths: [DEMO_8, DEMO_9],
  },
  // 9. Grains — package + 1 kg pack, ageing (72h), 0 photos
  {
    key: 'offer-09-buckwheat',
    cardKey: 'card-09-buckwheat',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-south',
    category: 'grains',
    title: 'Гречка ядрица алтайская пропаренная тест',
    priceAmount: '690',
    priceUnitCode: 'package',
    priceUnitValue: null,
    packAmount: '1',
    packUnit: 'kg',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: чистая крупа без примесей.',
    status: 'active',
    ageMinutes: 72 * 60,
    photoAssetPaths: [],
  },
  // 10. Meat — fresh 30 min, kg, 2 photos
  {
    key: 'offer-10-beef',
    cardKey: 'card-10-beef',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-market',
    category: 'meat',
    title: 'Говядина мякоть охлаждённая без кости тест',
    priceAmount: '4400',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '4050',
    wholesaleBatchCount: 10,
    wholesaleContainer: 'unit',
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: свежая разделка.',
    status: 'active',
    ageMinutes: 30,
    photoAssetPaths: [DEMO_0, DEMO_4],
  },
  // 11. Meat — near-archive (160h), kg, 1 photo
  {
    key: 'offer-11-kazy',
    cardKey: 'card-11-kazy',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-market',
    category: 'meat',
    title: 'Казы домашние натуральные в оболочке тест',
    priceAmount: '6200',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: проверка статуса близко к архиву.',
    status: 'active',
    ageMinutes: 160 * 60,
    photoAssetPaths: [DEMO_5],
  },
  // 12. Honey/Beverages — 3 photos (including welcome-demo-honey.webp), piece + 500 ml pack
  {
    key: 'offer-12-honey',
    cardKey: 'card-12-honey',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-shop',
    category: 'honey_beverages',
    title: 'Мёд горный разнотравье натуральный тест',
    priceAmount: '3800',
    priceUnitCode: 'piece',
    priceUnitValue: null,
    packAmount: '500',
    packUnit: 'ml',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: стеклянная банка 500 мл.',
    status: 'active',
    ageMinutes: 20,
    photoAssetPaths: [DEMO_HONEY, DEMO_1, DEMO_2],
  },
  // 13. Honey/Beverages — liter, 1 photo
  {
    key: 'offer-13-kymyz',
    cardKey: 'card-13-kymyz',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-shop',
    category: 'honey_beverages',
    title: 'Кумыс саумал натуральный свежий тест',
    priceAmount: '1600',
    priceUnitCode: 'liter',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: охлаждённый напиток.',
    status: 'active',
    ageMinutes: 55,
    photoAssetPaths: [DEMO_6],
  },
  // 14. Fish — kg, 2 photos
  {
    key: 'offer-14-trout',
    cardKey: 'card-14-trout',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-market',
    category: 'fish',
    title: 'Форель радужная охлаждённая потрошёная тест',
    priceAmount: '5400',
    priceUnitCode: 'kg',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: средний вес тушки 1.2–1.5 кг.',
    status: 'active',
    ageMinutes: 120,
    photoAssetPaths: [DEMO_7, DEMO_8],
  },
  // 15. Nuts/Sweets — long title (76 chars ending with " тест"), package + 250 g pack, 1 photo
  {
    key: 'offer-15-almonds-long',
    cardKey: 'card-15-almonds-long',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-shop',
    category: 'nuts_sweets',
    title: 'Миндаль золотистый жареный без соли и добавок калиброванный премиальный тест',
    priceAmount: '1950',
    priceUnitCode: 'package',
    priceUnitValue: null,
    packAmount: '250',
    packUnit: 'g',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: герметичный зип-пакет 250 г.',
    status: 'active',
    ageMinutes: 45,
    photoAssetPaths: [DEMO_9],
  },
  // 16. Oils/Sauces — wholesale-only (ОПТ), carton, 1 photo
  {
    key: 'offer-16-oil-opt',
    cardKey: 'card-16-oil-opt',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-south',
    category: 'oils_sauces',
    title: 'Масло подсолнечное нерафинированное тест',
    priceAmount: null,
    priceUnitCode: 'liter',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: '740',
    wholesaleBatchCount: 2,
    wholesaleContainer: 'carton',
    wholesaleContainerText: null,
    wholesalePerContainer: '12',
    sellerComment: 'Тестовая позиция: оптовая поставка коробками по 12 л.',
    status: 'active',
    ageMinutes: 240,
    photoAssetPaths: [DEMO_3],
  },
  // 17. Eggs/Spices — unit 'other' (лоток), 0 photos
  {
    key: 'offer-17-eggs',
    cardKey: 'card-17-eggs',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-market',
    category: 'eggs_spices',
    title: 'Яйцо куриное домашнее отборное С0 тест',
    priceAmount: '1850',
    priceUnitCode: 'other',
    priceUnitValue: 'лоток',
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: лоток 30 штук (неактивна для проверки фильтрации).',
    status: 'inactive',
    ageMinutes: 70,
    photoAssetPaths: [],
  },
  // 18. Bakery — private home point (no coords, no contacts), piece, 2 photos
  {
    key: 'offer-18-samsa-home',
    cardKey: 'card-18-samsa-home',
    sellerKey: 'seller-home-bakery',
    locationKey: 'loc-home-private',
    category: 'bakery',
    title: 'Самса слоёная с говядиной из тандыра тест',
    priceAmount: '450',
    priceUnitCode: 'piece',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: частная точка без координат и контактов.',
    status: 'active',
    ageMinutes: 35,
    photoAssetPaths: [DEMO_1, DEMO_4],
  },
  // 19. Bakery — INACTIVE #1, piece, 1 photo
  {
    key: 'offer-19-bread-inactive',
    cardKey: 'card-19-bread-inactive',
    sellerKey: 'seller-home-bakery',
    locationKey: 'loc-home-private',
    category: 'bakery',
    title: 'Лепёшка тандырная с кунжутом горячая тест',
    priceAmount: '300',
    priceUnitCode: 'piece',
    priceUnitValue: null,
    packAmount: null,
    packUnit: null,
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: неактивна (проверка фильтрации статусов).',
    status: 'inactive',
    ageMinutes: 150,
    photoAssetPaths: [DEMO_2],
  },
  // 20. Spices — active + OPERATOR-REMOVED (1 operator-removed card in dataset)
  {
    key: 'offer-20-spices-removed',
    cardKey: 'card-20-spices-removed',
    sellerKey: 'seller-market-multi',
    locationKey: 'loc-market-north',
    category: 'eggs_spices',
    title: 'Приправа для плова зира и барбарис тест',
    priceAmount: '550',
    priceUnitCode: 'package',
    priceUnitValue: null,
    packAmount: '100',
    packUnit: 'g',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: снята оператором для проверки модерации.',
    status: 'active',
    ageMinutes: 50,
    operatorRemoved: true,
    photoAssetPaths: [DEMO_5],
  },
  // 21. Honey/Beverages — distinct 20th card (so dataset has exact 20 distinct cards and 21 offer rows with the 2-point shared apples card)
  {
    key: 'offer-21-tea',
    cardKey: 'card-21-tea',
    sellerKey: 'seller-farm-pavilion',
    locationKey: 'loc-farm-shop',
    category: 'honey_beverages',
    title: 'Чай чёрный гранулированный кенийский тест',
    priceAmount: '1450',
    priceUnitCode: 'package',
    priceUnitValue: null,
    packAmount: '250',
    packUnit: 'g',
    wholesalePriceAmount: null,
    wholesaleBatchCount: null,
    wholesaleContainer: null,
    wholesaleContainerText: null,
    wholesalePerContainer: null,
    sellerComment: 'Тестовая позиция: крепкий рассыпной чай в пачке 250 г.',
    status: 'active',
    ageMinutes: 85,
    photoAssetPaths: [DEMO_0],
  },
];

export function deterministicUuid(batchId: string, key: string): string {
  const bytes = createHash('sha256')
    .update(`astap-test-seed-v1\0${batchId}\0${key}`, 'utf8')
    .digest()
    .subarray(0, 16);
  // RFC 4122 version 4 / variant 1 bits so z.uuid() accepts every generated id.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface SyntheticDatasetValidation {
  valid: boolean;
  errors: string[];
  stats: {
    cards: number;
    offers: number;
    sellers: number;
    locations: number;
    activeOffers: number;
    inactiveOffers: number;
    operatorRemovedOffers: number;
    wholesaleOnlyOffers: number;
    retailAndWholesaleOffers: number;
    privateHomeLocations: number;
    sharedCardGroups: number;
    longTitlesCount: number;
    photoCounts: Record<number, number>;
    categories: string[];
  };
}

export function validateSyntheticFoodDataset(
  offers: readonly SyntheticOfferSpec[] = SYNTHETIC_FOOD_OFFERS,
  sellers: readonly SyntheticSellerSpec[] = SYNTHETIC_FOOD_SELLERS,
  locations: readonly SyntheticLocationSpec[] = SYNTHETIC_FOOD_LOCATIONS,
): SyntheticDatasetValidation {
  const errors: string[] = [];
  const sellerKeys = new Set(sellers.map((s) => s.key));
  const locationMap = new Map(locations.map((l) => [l.key, l]));

  if (offers.length !== EXACT_SYNTHETIC_OFFER_COUNT) {
    errors.push(`Expected exact ${EXACT_SYNTHETIC_OFFER_COUNT} offers, got ${offers.length}`);
  }
  if (sellers.length !== 4) {
    errors.push(`Expected 4 synthetic sellers, got ${sellers.length}`);
  }
  if (locations.length !== 6) {
    errors.push(`Expected 6 synthetic locations, got ${locations.length}`);
  }

  for (const seller of sellers) {
    if (!seller.displayName.startsWith('Тестовый стенд')) {
      errors.push(`Seller ${seller.key} displayName must clearly identify synthetic test stand`);
    }
  }

  let privateHomeLocations = 0;
  for (const loc of locations) {
    if (!sellerKeys.has(loc.sellerKey)) {
      errors.push(`Location ${loc.key} references unknown seller ${loc.sellerKey}`);
    }
    if (loc.type === 'home') {
      privateHomeLocations += 1;
      if (loc.latitude !== null || loc.longitude !== null) {
        errors.push(`Private home location ${loc.key} must not have coordinates`);
      }
    } else if (loc.latitude === null || loc.longitude === null) {
      errors.push(`Public location ${loc.key} must have coordinates`);
    }
  }

  const offerKeys = new Set<string>();
  const cardLocations = new Map<string, Set<string>>();
  const photoCounts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  const categories = new Set<string>();

  let activeOffers = 0;
  let inactiveOffers = 0;
  let operatorRemovedOffers = 0;
  let wholesaleOnlyOffers = 0;
  let retailAndWholesaleOffers = 0;
  let longTitlesCount = 0;

  for (const offer of offers) {
    if (offerKeys.has(offer.key)) errors.push(`Duplicate offer key ${offer.key}`);
    offerKeys.add(offer.key);

    if (!sellerKeys.has(offer.sellerKey)) errors.push(`Offer ${offer.key} unknown sellerKey ${offer.sellerKey}`);
    const loc = locationMap.get(offer.locationKey);
    if (!loc) errors.push(`Offer ${offer.key} unknown locationKey ${offer.locationKey}`);
    else if (loc.sellerKey !== offer.sellerKey) errors.push(`Offer ${offer.key} location seller mismatch`);

    if (!TEST_TITLE_SUFFIX_PATTERN.test(offer.title)) {
      errors.push(`Offer ${offer.key} title must end with " тест": ${offer.title}`);
    }
    if (offer.title !== offer.title.trim() || offer.title.length > OFFER_TITLE_MAX_LENGTH) {
      errors.push(`Offer ${offer.key} title exceeds ${OFFER_TITLE_MAX_LENGTH} chars or is untrimmed`);
    }
    if (offer.title.length >= 70 && offer.title.length <= 79) {
      longTitlesCount += 1;
    }

    if (offer.priceAmount === null && offer.wholesalePriceAmount === null) {
      errors.push(`Offer ${offer.key} must have retail or wholesale price`);
    }
    if (offer.priceAmount === null && offer.wholesalePriceAmount !== null) wholesaleOnlyOffers += 1;
    if (offer.priceAmount !== null && offer.wholesalePriceAmount !== null) retailAndWholesaleOffers += 1;

    if ((offer.packAmount === null) !== (offer.packUnit === null)) {
      errors.push(`Offer ${offer.key} packAmount/packUnit must both be set or both null`);
    }
    if (offer.packAmount !== null && !['package', 'piece'].includes(offer.priceUnitCode)) {
      errors.push(`Offer ${offer.key} pack requires package or piece priceUnitCode`);
    }

    if (offer.status === 'active') activeOffers += 1;
    else inactiveOffers += 1;
    if (offer.operatorRemoved) operatorRemovedOffers += 1;

    const locationsForCard = cardLocations.get(offer.cardKey) ?? new Set<string>();
    locationsForCard.add(offer.locationKey);
    cardLocations.set(offer.cardKey, locationsForCard);
    const pCount = offer.photoAssetPaths.length;
    photoCounts[pCount] = (photoCounts[pCount] ?? 0) + 1;
    categories.add(offer.category);
  }

  const distinctCards = cardLocations.size;
  const sharedCardGroups = [...cardLocations.values()].filter((locs) => locs.size >= 2).length;

  if (distinctCards !== EXACT_SYNTHETIC_CARD_COUNT) {
    errors.push(`Expected exact ${EXACT_SYNTHETIC_CARD_COUNT} distinct product cards, got ${distinctCards}`);
  }
  if (inactiveOffers !== 2) errors.push(`Expected 2 inactive offers, got ${inactiveOffers}`);
  if (operatorRemovedOffers !== 1) errors.push(`Expected 1 operator-removed offer, got ${operatorRemovedOffers}`);
  if (sharedCardGroups < 1) errors.push('Expected at least 1 multi-point shared card spanning >= 2 locations');
  if (privateHomeLocations < 1) errors.push('Expected at least 1 private home location');
  if (longTitlesCount < 2) errors.push(`Expected >= 2 long titles (70-79 chars), got ${longTitlesCount}`);
  for (const n of [0, 1, 2, 3]) {
    if ((photoCounts[n] ?? 0) < 1) errors.push(`Expected at least 1 offer with ${n} photos`);
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      cards: distinctCards,
      offers: offers.length,
      sellers: sellers.length,
      locations: locations.length,
      activeOffers,
      inactiveOffers,
      operatorRemovedOffers,
      wholesaleOnlyOffers,
      retailAndWholesaleOffers,
      privateHomeLocations,
      sharedCardGroups,
      longTitlesCount,
      photoCounts,
      categories: [...categories].sort(),
    },
  };
}
