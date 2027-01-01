'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { LOCATION_TYPES, type LocationType, type LocationView } from '../../../modules/locations/contracts/location.contract';
import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '../../../modules/offers/drafts/offer-draft.contract';
import { PACK_UNIT_LABELS, PACK_UNITS, type PackUnit } from '../../../modules/offers/pack/pack';
import { PRICE_UNIT_LABELS } from '../../../modules/offers/price-unit/price-unit';
import { formatPack } from '../../../modules/offers/pack/pack';
import { priceBasisText } from '../../../modules/offers/price-unit/price-basis';
import {
  canonicalDecimal,
  formatWholesaleBatch,
  isListedContainer,
  WHOLESALE_LISTED_CONTAINERS,
  WHOLESALE_PER_CONTAINER_PATTERN,
  wholesaleContainerName,
  wholesaleInOne,
  type WholesaleContainer,
} from '../../../modules/offers/wholesale/wholesale';
import { WholesaleLine } from '../../(buyer)/_ui/WholesaleLine';
import { revealSuggestion } from '../../(buyer)/_ui/product-suggestions';
import type { SellerChangeSetView } from '../../../modules/seller-input/contracts/seller-change-set.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { formatAmount } from '../../_components/format-amount';
import { Bar, Check, DesktopSplit, ErrorLine, focusPointEditLabel, Ic, Phone, PointEditLabel, shakeErrors, Sheet, Thumb, Toast, TOAST_MS } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import desktop from './seller-desktop.module.css';
import { safeCardConfirmBack } from './input-hub';
import { CommentTranslationAssist } from './CommentTranslationAssist';
import { PhotoField, readyPhotoIds, readyTiles, type PhotoTile } from './PhotoField';
import { CardPreviewScreen, type PreviewState } from './CardPreviewScreen';
import { SellerTradingPoints } from './SellerTradingPoints';
import { AddressSuggestionInput } from './AddressSuggestionInput';
import { MarketLocationFields, useMarketDirectory } from './MarketLocationFields';
import { emptyMarketDraft, marketPayload, type MarketDraft } from './market-draft';
import { isMarketLocationType } from '@/modules/locations/market/market-location';
import { pluralKey, type SellerCard } from './card-model';
import {
  createBody,
  draftPayload,
  emptyCardValues,
  emptyWholesaleDraft,
  formatWholesaleCalculation,
  markWholesaleReview,
  validPrice,
  validateWholesale,
  wholesaleBasisKey,
  wholesaleDraftFrom,
  FIELD_ORDER,
  keepsLink,
  acceptAmountInput,
  normalizeAmount,
  packAllowed,
  previewAvailability,
  previewBody,
  priceError,
  sameCardValues,
  unitDraftFrom,
  updateBody,
  validateCard,
  valuesFromDraft,
  type CardErrors,
  type CardValues,
  type UnitCode,
  type UnitDraft,
  type WholesaleDraft,
  type WholesaleErrors,
} from './card-editor-state';
import { derivedSellerName } from './offer-editor-state';

export type CardEditorMode =
  | { kind: 'create'; draft: OfferDraftView | null }
  | { kind: 'edit'; card: SellerCard }
  | { kind: 'point'; card: SellerCard; offer: SellerOfferView };

// Values restored from a proposed ChangeSet after «Вернуться к правке».
export type CardEditorInitial = { values: Partial<CardValues>; photoIds?: string[] };

type ApiResult = { changeSet?: SellerChangeSetView; seller?: SellerView; location?: LocationView; draft?: OfferDraftView; error?: { code?: string } };
type Suggestion = { id: string; name: string };
type NewPoint = { name: string; addressText: string; addressDirectoryEntryId: string | null; type: LocationType; sellerName: string };

const UNIT_CODES: UnitCode[] = ['kg', 'liter', 'piece', 'package', 'other'];

function price(amount: string | null | undefined) {
  return amount ? `${formatAmount(amount)} ₸` : '';
}

// The saved amount as the Seller sees it in the field: «5 000», not «5000.00».
function formatInput(amount: string | null | undefined) {
  return amount ? formatAmount(amount).replace(/\u00a0/g, ' ') : '';
}

function startValues(mode: CardEditorMode, seller: SellerView | null, initial?: CardEditorInitial, initialPointId?: string | null): CardValues {
  const base = emptyCardValues();
  const locations = seller?.locations ?? [];
  let values: CardValues;
  if (mode.kind === 'create') {
    values = mode.draft
      ? valuesFromDraft(mode.draft.payload, new Set(locations.map((location) => location.id)))
      // seller-ai-text-real-parser §16: «Добавить товары в эту точку» opens a new card for exactly that point.
      : initialPointId && locations.some((location) => location.id === initialPointId)
        ? { ...base, points: { [initialPointId]: { selected: true, ownPrice: null } } }
        : { ...base, points: locations.length === 1 ? { [locations[0]!.id]: { selected: true, ownPrice: null } } : {} };
  } else {
    const lead = mode.card.lead;
    values = {
      ...base,
      title: lead.product.name,
      productId: lead.product.id,
      linkedName: lead.product.id ? lead.product.name : null,
      wholesaleOnly: mode.kind !== 'point' && lead.price === null && lead.wholesale !== null,
      amount: formatInput(mode.kind === 'point' ? mode.offer.price?.amount : mode.card.commonPrice ?? lead.price?.amount),
      unit: unitDraftFrom(lead.price?.unitChoice ?? lead.wholesale?.unitChoice),
      packOpen: lead.pack !== null,
      packAmount: lead.pack?.amount ?? '',
      packUnit: lead.pack?.unit ?? 'g',
      comment: lead.sellerComment ?? '',
      wholesale: wholesaleDraftFrom(lead.wholesale),
      applyPrice: Object.fromEntries(mode.card.offers.map((offer) => [offer.id, !offer.priceOwn])),
    };
  }
  return { ...values, ...initial?.values };
}

// AI-S09 in the «ИИ выключен» mode (seller-showcase-editor §2): one editor for a new card, a draft, a change in all
// points and the price of one point. Full screen on phones, a dialog on desktop; overlay rules PROJECT_RULES §18.4.
export function CardEditor({ mode, seller: initialSeller, initial, initialFocus, initialPointId, reopen, back, commentTranslationEnabled, onClose, onSaved, onReload }: {
  mode: CardEditorMode;
  seller: SellerView | null;
  initial?: CardEditorInitial;
  initialFocus?: 'photos';
  // A new card started from a trading point (`at=`): that point is the selected target.
  initialPointId?: string | null;
  // Query that reopens this editor from the review page («Вернуться к правке»).
  reopen: string;
  // Return path after confirming or backing out (e.g. `/seller?actuality=1` or `/seller/points/<id>/products`).
  back?: string | null;
  commentTranslationEnabled: boolean;
  onClose: () => void;
  // A draft was saved or deleted: the showcase re-reads and closes the editor.
  onSaved: (kind: 'draftSaved' | 'draftDeleted') => void;
  // «Обновить» after a change from another device: re-read the card and reopen with the Seller's values on top.
  onReload: (values: CardValues, photoIds: string[]) => void;
}) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const ids = useId();
  const [seller, setSeller] = useState<SellerView | null>(initialSeller);
  const locations = seller?.locations ?? [];
  const [start] = useState(() => startValues(mode, initialSeller, initial, initialPointId));
  const [values, setValues] = useState<CardValues>(start);
  const [startPhotoIds] = useState<string[]>(() => initial?.photoIds
    ?? (mode.kind === 'create' ? mode.draft?.payload.photoIds ?? [] : mode.card.lead.photos?.map((photo) => photo.id) ?? []));
  const [photos, setPhotos] = useState<PhotoTile[]>(() => readyTiles(startPhotoIds));
  const [photoBlock, setPhotoBlock] = useState<'photos.waitUpload' | 'photos.fixFailed' | null>(null);
  const [errors, setErrors] = useState<CardErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<'send' | 'draft' | 'delete' | null>(null);
  const [failure, setFailure] = useState<'send' | 'draft' | 'conflict' | 'noChanges' | null>(null);
  const [overlay, setOverlay] = useState<'discard' | 'deleteDraft' | 'unit' | 'points' | 'wholesale' | null>(null);
  // wholesale-price §3.1: the sheet edits its own copy; «Сохранить» puts it into the editor values as a whole.
  const [wholesaleForm, setWholesaleForm] = useState<WholesaleDraft>(emptyWholesaleDraft);
  const [wholesaleErrors, setWholesaleErrors] = useState<WholesaleErrors>({});
  const [wholesaleAttempted, setWholesaleAttempted] = useState(false);
  // Full-screen steps of the editor: the form, the per-point prices (AI-S11), one point's price, a new point.
  const [view, setView] = useState<'form' | 'prices' | 'newPoint' | { pricePoint: string } | { editPoint: string }>('form');
  // pre-publication-buyer-preview: the Seller's private preview of this card (a screen of the editor; the form stays mounted)
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [pointAdded, setPointAdded] = useState(false);
  const [pointSaved, setPointSaved] = useState(false);
  const [newPoint, setNewPoint] = useState<NewPoint>({ name: '', addressText: '', addressDirectoryEntryId: null, type: 'shop', sellerName: '' });
  const [newPointErrors, setNewPointErrors] = useState<{ name?: boolean; address?: boolean }>({});
  // B-MARKET-TEXT: the same optional place inside a market as on «Мои точки» (P2-02.1: one point scenario)
  const [newPointMarket, setNewPointMarket] = useState<MarketDraft>(emptyMarketDraft);
  const marketDirectory = useMarketDirectory(view === 'newPoint');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [titleFocused, setTitleFocused] = useState(false);
  const [suggestDismissed, setSuggestDismissed] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const requestCloseRef = useRef<() => void>(() => undefined);
  const busyRef = useRef(false);
  // Card editor suggestion scroll: the title field block, whether this field session began with a touch, and whether
  // the current suggestion session has already scrolled it into view.
  const titleFieldRef = useRef<HTMLDivElement>(null);
  const titleTouchRef = useRef(false);
  const titleScrolledRef = useRef(false);
  const [pointReturn, setPointReturn] = useState<{ focusKey: string; overlay: 'points' | null; n: number } | null>(null);

  const isCreate = mode.kind === 'create';
  const isPoint = mode.kind === 'point';
  // A point edited from the card shows its new name at once (the card data of the showcase is read later).
  const pointName = (locationId: string, fallback: string) => locations.find((location) => location.id === locationId)?.name ?? fallback;
  const editPoint = (locationId: string, focusKey: string, returnOverlay: 'points' | null = null) => {
    setPointReturn((current) => ({ focusKey, overlay: returnOverlay, n: (current?.n ?? 0) + 1 }));
    setView({ editPoint: locationId });
  };
  const editLabel = (locationId: string, fallback: string) => t('points.editNamed', { name: pointName(locationId, fallback) });
  const draftId = mode.kind === 'create' ? mode.draft?.id ?? null : null;
  const currentPhotoIds = readyPhotoIds(photos);
  const photosChanged = photos.length !== startPhotoIds.length || currentPhotoIds.some((id, index) => id !== startPhotoIds[index]);
  const dirty = !sameCardValues(values, start) || photosChanged;
  const cardOffers = mode.kind === 'create' ? [] : mode.card.offers;
  const cardLocationIds = new Set(cardOffers.map((offer) => offer.location.id));

  // pre-publication-buyer-preview §3.2: the button is available when a buyer page can be shown at all
  const previewCheck = previewAvailability(values, mode.kind, {
    activePoints: cardOffers.filter((offer) => offer.status === 'active').length,
    uploading: photos.some((tile) => tile.status === 'uploading'),
  });
  function previewReason() {
    if (previewCheck.ok) return '';
    const fields = previewCheck.missing.filter((key) => key !== 'upload').map((key) => t(`preview.field.${key}`));
    if (!fields.length) return t('preview.upload');
    const prompt = t('preview.required', { fields: new Intl.ListFormat(locale).format(fields) });
    return previewCheck.missing.includes('upload') ? `${prompt} ${t('photos.waitUpload')}.` : prompt;
  }
  async function openPreview() {
    if (!previewCheck.ok || busyRef.current) return;
    const body = previewBody(values, mode.kind === 'create' ? { kind: 'create' } : { kind: 'edit', offerIds: cardOffers.map((offer) => offer.id) }, currentPhotoIds);
    // §20: what still blocks publication (the editor's own rules; the server validates again on the confirmation).
    const problems = [...new Set(Object.values(validateCard(values, mode.kind, locations.length).errors))] as MessageKey[];
    // one history entry: the device Back closes the preview first (contract §3.9)
    if (preview === null) window.history.pushState({ ...(window.history.state as object | null), kaidaPreview: true }, '');
    setPreview({ status: 'loading' });
    try {
      const response = await fetch(`/api/seller/card-preview?locale=${locale}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
      if (!response.ok) throw new Error('preview');
      const result = await response.json() as { previews: Extract<PreviewState, { status: 'ready' }>['pages'] };
      setPreview({ status: 'ready', pages: result.previews, change: mode.kind === 'edit', problems });
    } catch {
      setPreview({ status: 'error' });
    }
  }
  function closePreview() {
    if ((window.history.state as { kaidaPreview?: boolean } | null)?.kaidaPreview) window.history.back();
    else setPreview(null);
  }
  const previewOpen = preview !== null;
  useEffect(() => {
    if (!previewOpen) return;
    const onPop = () => setPreview(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [previewOpen]);
  // Options are chosen on mousedown, so choosing never blurs the field first.
  const suggestOpen = titleFocused && !suggestDismissed && suggestions.length > 0;

  // On a touch session the on-screen keyboard hides the list: when it opens, bring the field block near the top of the
  // scroll area once; a new opening after the list closed scrolls again. Mouse and keyboard focus never scroll.
  useEffect(() => {
    if (!suggestOpen) { titleScrolledRef.current = false; return; }
    if (titleScrolledRef.current || !titleTouchRef.current) return;
    titleScrolledRef.current = true;
    titleFieldRef.current?.scrollIntoView({ block: 'start' });
  }, [suggestOpen]);

  useEffect(() => {
    if (initialFocus !== 'photos' || isPoint) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`${ids}-photos`)?.scrollIntoView({ block: 'center' });
      document.getElementById(`${ids}-photo-add`)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [ids, initialFocus, isPoint]);

  function requestClose() {
    if (busyRef.current) return;
    // SellerTradingPoints owns Back/Escape and its point-only discard confirmation while embedded here.
    if (typeof view === 'object' && 'editPoint' in view) return;
    if (suggestOpenRef.current) { setSuggestDismissed(true); return; }
    if (overlay) setOverlay(null);
    else if (view !== 'form') setView('form');
    else if (dirty) setOverlay('discard');
    else onClose();
  }
  const editingPointRef = useRef(false);
  const suggestOpenRef = useRef(false);
  useEffect(() => {
    requestCloseRef.current = requestClose;
    editingPointRef.current = typeof view === 'object' && 'editPoint' in view;
    suggestOpenRef.current = suggestOpen;
  });

  // Escape and the phone's Back close the top layer first, then ask before discarding changes.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !editingPointRef.current) {
        event.preventDefault();
        requestCloseRef.current();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Catalog suggestions while the Seller types (from 2 letters); a help, never a requirement.
  const suggestQuery = values.title.trim();
  useEffect(() => {
    if (isPoint || suggestQuery.length < 2 || (values.linkedName && keepsLink(suggestQuery, values.linkedName))) {
      const timer = window.setTimeout(() => setSuggestions([]), 0);
      return () => window.clearTimeout(timer);
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      void fetch(`/api/catalog/suggestions?${new URLSearchParams({ q: suggestQuery, locale })}`, { cache: 'no-store' })
        .then(async (response) => response.ok ? (await response.json() as { suggestions: Suggestion[] }).suggestions : [])
        .then((found) => { if (alive) { setSuggestions(found); setActiveSuggestion(-1); } })
        .catch(() => undefined);
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [suggestQuery, locale, isPoint, values.linkedName]);

  function update(patch: Partial<CardValues>) {
    setValues((current) => {
      let next = { ...current, ...patch };
      // A change of the retail unit or pack sends the wholesale line back for review (wholesale-price §3.1).
      if (next.wholesale && !('wholesale' in patch) && wholesaleBasisKey(next) !== wholesaleBasisKey(current)) {
        next = { ...next, wholesale: markWholesaleReview(next.wholesale) };
        setRetailReview(false);
      }
      if (attempted) setErrors(validateCard(next, mode.kind, locations.length).errors);
      return next;
    });
    setFailure(null);
  }

  function setTitle(title: string) {
    const linked = keepsLink(title, values.linkedName);
    update({ title, ...(linked ? {} : { productId: null, linkedName: null }) });
    setSuggestDismissed(false);
  }

  // Focus moves after React has committed the change: an effect of this render runs after the closing sheet has
  // returned focus to its opener, so the requested field wins on a slow device as well.
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null);
  const focusField = (id: string) => setFocusRequest((current) => ({ id, n: (current?.n ?? 0) + 1 }));
  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.id)?.focus();
  }, [focusRequest]);

  useEffect(() => {
    if (view === 'form' && pointReturn) focusPointEditLabel(pointReturn.focusKey);
  }, [view, overlay, pointReturn]);

  useEffect(() => {
    if (!pointSaved) return;
    const timer = window.setTimeout(() => setPointSaved(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [pointSaved]);

  function chooseSuggestion(suggestion: Suggestion) {
    update({ title: suggestion.name, productId: suggestion.id, linkedName: suggestion.name });
    setSuggestDismissed(true);
    setSuggestions([]);
    focusField(`${ids}-title`);
  }

  function onTitleKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!suggestOpen) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSuggestion((index) => (index + 1) % suggestions.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSuggestion((index) => (index <= 0 ? suggestions.length - 1 : index - 1)); }
    else if (event.key === 'Enter' && activeSuggestion >= 0) { event.preventDefault(); chooseSuggestion(suggestions[activeSuggestion]!); }
    else if (event.key === 'Escape') { event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); setSuggestDismissed(true); }
  }

  function chooseUnit(code: UnitCode) {
    const unit: UnitDraft = { code, custom: code === 'other' ? values.unit.custom : '' };
    // Changing the unit away from a package or piece clears the pack.
    update({ unit, ...(packAllowed(code) ? { packOpen: code === 'package' ? true : values.packOpen } : { packOpen: false, packAmount: '' }) });
    setOverlay(null);
    focusField(code === 'other' ? `${ids}-custom` : `${ids}-unit`);
  }

  function togglePoint(locationId: string, selected: boolean) {
    const current = values.points[locationId];
    update({ points: { ...values.points, [locationId]: { selected, ownPrice: current?.ownPrice ?? null } } });
  }

  function toggleAllPoints(selected: boolean) {
    const available = locations.filter((location) => !cardLocationIds.has(location.id));
    update({ points: Object.fromEntries(available.map((location) => [location.id, { selected, ownPrice: values.points[location.id]?.ownPrice ?? null }])) });
  }

  function focusFirstError(found: CardErrors) {
    const field = FIELD_ORDER.find((key) => found[key]);
    const target = field === 'unit' && values.unit.code === 'other' ? `${ids}-custom` : field ? `${ids}-${field}` : null;
    if (target) focusField(target);
  }

  async function post(url: string, body: unknown, method = 'POST'): Promise<{ ok: boolean; data: ApiResult }> {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({})) as ApiResult;
    return { ok: response.ok, data };
  }

  function openReview(changeSetId: string) {
    const next = new URLSearchParams({ back: safeCardConfirmBack(back), reopen });
    router.push(`/seller/change-sets/${changeSetId}?${next.toString()}`);
  }

  function fail(code: string | undefined) {
    if (code === 'OFFER_CHANGED') setFailure('conflict');
    else if (code === 'OFFER_UPDATE_NO_CHANGES') setFailure('noChanges');
    else if (code === 'CARD_POINT_ALREADY_ADDED') setErrors((current) => ({ ...current, points: 'card.pointExists' }));
    else setFailure('send');
    busyRef.current = false;
    setBusy(null);
  }

  async function send(resetPrice = false) {
    if (busyRef.current) return;
    shakeErrors();
    setAttempted(true);
    const { errors: found, payload } = validateCard(values, mode.kind, locations.length);
    const pointPriceProblem = isPoint && !resetPrice ? priceError(values.amount) : null;
    setErrors(isPoint ? (pointPriceProblem ? { price: pointPriceProblem } : {}) : found);
    if (isPoint ? pointPriceProblem : !payload) {
      focusFirstError(found);
      return;
    }
    const pending = photos.some((tile) => tile.status === 'uploading') ? 'photos.waitUpload'
      : photos.some((tile) => tile.status === 'error') ? 'photos.fixFailed' : null;
    setPhotoBlock(pending);
    if (pending) {
      requestAnimationFrame(() => document.getElementById(`${ids}-photos`)?.scrollIntoView({ block: 'center' }));
      return;
    }
    busyRef.current = true;
    setBusy('send');
    setFailure(null);
    try {
      const request = mode.kind === 'create'
        ? post('/api/seller/cards/change-sets', createBody(values, payload!, currentPhotoIds, draftId))
        : mode.kind === 'edit'
          ? post(`/api/seller/cards/${mode.card.cardId}/change-sets`, updateBody(values, payload!, currentPhotoIds, mode.card.offers))
          : post(`/api/seller/offers/${mode.offer.id}/price-change-sets`, {
            revision: mode.offer.revision,
            price: resetPrice ? null : normalizeAmount(values.amount),
          });
      const { ok, data } = await request;
      if (ok && data.changeSet) {
        openReview(data.changeSet.id);
        return;
      }
      fail(data.error?.code);
    } catch {
      fail(undefined);
    }
  }

  async function saveDraft() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('draft');
    setFailure(null);
    try {
      const body = draftPayload(values, currentPhotoIds);
      const { ok } = await post(draftId ? `/api/seller/drafts/${draftId}` : '/api/seller/drafts', body, draftId ? 'PUT' : 'POST');
      busyRef.current = false;
      setBusy(null);
      if (ok) onSaved('draftSaved');
      else setFailure('draft');
    } catch {
      busyRef.current = false;
      setBusy(null);
      setFailure('draft');
    }
  }

  async function deleteDraft() {
    if (!draftId || busyRef.current) return;
    busyRef.current = true;
    setBusy('delete');
    try {
      const { ok } = await post(`/api/seller/drafts/${draftId}`, undefined, 'DELETE');
      busyRef.current = false;
      setBusy(null);
      if (ok) onSaved('draftDeleted');
      else { setOverlay(null); setFailure('draft'); }
    } catch {
      busyRef.current = false;
      setBusy(null);
      setOverlay(null);
      setFailure('draft');
    }
  }

  // Point creation over the editor (existing S3 flow); the new point comes back selected.
  async function savePoint() {
    const found = { name: newPoint.name.trim() === '', address: newPoint.addressText.trim() === '' };
    setNewPointErrors(found);
    if (found.name || found.address || busyRef.current) return;
    busyRef.current = true;
    setBusy('send');
    try {
      const location = { name: newPoint.name, type: newPoint.type, addressText: newPoint.addressText, ...(newPoint.addressDirectoryEntryId ? { addressDirectoryEntryId: newPoint.addressDirectoryEntryId } : {}), ...marketPayload(newPoint.type, newPointMarket) };
      let created: LocationView | undefined;
      if (!seller) {
        const { ok, data } = await post('/api/seller/setup', { seller: { displayName: derivedSellerName(newPoint.sellerName, newPoint.name) }, location });
        if (ok && data.seller) { setSeller(data.seller); created = data.seller.locations[0]; }
      } else {
        const { ok, data } = await post('/api/seller/locations', location);
        if (ok && data.location) { const made = data.location; setSeller((current) => current ? { ...current, locations: [...current.locations, made] } : current); created = made; }
      }
      busyRef.current = false;
      setBusy(null);
      if (!created) { setFailure('send'); return; }
      update({ points: { ...values.points, [created.id]: { selected: true, ownPrice: null } } });
      setNewPoint({ name: '', addressText: '', addressDirectoryEntryId: null, type: 'shop', sellerName: '' });
      setNewPointMarket(emptyMarketDraft());
      setView('form');
      setPointAdded(true);
      window.setTimeout(() => setPointAdded(false), TOAST_MS);
    } catch {
      busyRef.current = false;
      setBusy(null);
      setFailure('send');
    }
  }

  // The wholesale line as the buyer will read it: the unit label and basis, the batch with its forms.
  const wholesaleUnit = values.unit.code === '' ? '' : values.unit.code === 'other' ? values.unit.custom.trim() : PRICE_UNIT_LABELS[locale][values.unit.code];
  const packAmountNow = normalizeAmount(values.packAmount);
  const packText = packAllowed(values.unit.code) && values.packOpen && packAmountNow !== '' && Number(packAmountNow) > 0
    ? formatPack({ amount: packAmountNow, unit: values.packUnit }, locale) : null;
  const wholesaleBasis = priceBasisText(wholesaleUnit || null, packText);
  const requireWholesalePer = !values.wholesaleOnly;
  function wholesaleBatchText(draft: WholesaleDraft): string {
    if (draft.container === '') return '…';
    const per = normalizeAmount(draft.perContainer);
    const perOk = WHOLESALE_PER_CONTAINER_PATTERN.test(per) && Number(per) > 0;
    const count = Number(draft.batchCount.replace(/\s/g, ''));
    const text = formatWholesaleBatch({
      amount: '0',
      batchCount: Number.isInteger(count) && count > 0 ? count : 1,
      container: draft.container,
      containerText: draft.containerText.trim() || '…',
      perContainer: draft.container !== 'unit' && perOk ? canonicalDecimal(per) : null,
    }, wholesaleUnit, locale);
    return draft.container === 'unit' || perOk || !requireWholesalePer ? text : `${text} (≈\u00a0?\u00a0${wholesaleUnit})`;
  }
  const wholesaleShown = (draft: WholesaleDraft) => ({
    wholesale: {
      amount: validPrice(draft.amount) ?? (normalizeAmount(draft.amount) || '0'),
      currency: 'KZT' as const,
      ...(values.wholesaleOnly ? { unit: wholesaleUnit || null } : {}),
      batch: wholesaleBatchText(draft),
    },
    price: values.wholesaleOnly ? null : { amount: '0', currency: 'KZT' as const, unit: wholesaleUnit || null },
    ...(packText ? { pack: packText } : {}),
  });
  const containerLabel = (container: WholesaleContainer) => container === 'unit' ? wholesaleUnit
    : container === 'other' ? t('wholesale.containerOther') : wholesaleContainerName(container, locale);
  const perContainerLabel = (draft: WholesaleDraft) => {
    if (draft.container === 'other') {
      return t('wholesale.perContainerOther', { unit: wholesaleUnit, text: draft.containerText.trim() || '…' });
    }
    if (draft.container === 'box') return t('wholesale.perContainerBox', { unit: wholesaleUnit });
    if (draft.container === 'bag') return t('wholesale.perContainerBag', { unit: wholesaleUnit });
    if (draft.container === 'carton') return t('wholesale.perContainerCarton', { unit: wholesaleUnit });
    if (draft.container === 'net') return t('wholesale.perContainerNet', { unit: wholesaleUnit });
    if (draft.container === 'package') return t('wholesale.perContainerPackage', { unit: wholesaleUnit });
    return '';
  };
  const [retailReview, setRetailReview] = useState(false);
  const wholesaleReviewText = (draft: WholesaleDraft) => {
    if (retailReview && !values.wholesaleOnly) {
      return isListedContainer(draft.container)
        ? t('wholesale.reviewRetail', { unit: wholesaleUnit, inOne: wholesaleInOne(draft.container, locale) })
        : t('wholesale.reviewRetailGeneric');
    }
    return isListedContainer(draft.container)
      ? t('wholesale.reviewPer', { unit: wholesaleUnit, inOne: wholesaleInOne(draft.container, locale) })
      : t('wholesale.reviewRequired');
  };

  function toggleWholesaleOnly() {
    const nextOnly = !values.wholesaleOnly;
    let nextWholesale = values.wholesale;
    if (!nextOnly && nextWholesale && nextWholesale.container !== 'unit' && nextWholesale.perContainer.trim() === '') {
      // wholesale-only §2.1: switching back to retail requires perContainer conversion for non-unit containers.
      nextWholesale = { ...nextWholesale, needsReview: true };
      setRetailReview(true);
    } else if (nextOnly && nextWholesale?.needsReview && validateWholesale(nextWholesale, { requirePerContainer: false }).input !== null) {
      nextWholesale = { ...nextWholesale, needsReview: false };
      setRetailReview(false);
    }
    update({ wholesaleOnly: nextOnly, wholesale: nextWholesale });
  }

  function openWholesale() {
    if (values.unit.code === '') {
      setAttempted(true);
      setErrors((current) => ({ ...current, unit: 'card.unitRequired' }));
      setOverlay('unit');
      return;
    }
    setWholesaleForm(values.wholesale ? { ...values.wholesale } : emptyWholesaleDraft());
    setWholesaleErrors({});
    setWholesaleAttempted(false);
    setOverlay('wholesale');
  }
  function saveWholesale() {
    const checked = validateWholesale(wholesaleForm, { requirePerContainer: requireWholesalePer });
    setWholesaleErrors(checked.errors);
    setWholesaleAttempted(true);
    if (!checked.input) {
      shakeErrors();
      const first = (['amount', 'batch', 'containerText', 'perContainer'] as const).find((field) => checked.errors[field]);
      if (first) document.getElementById(`${ids}-ws-${first}`)?.focus();
      return;
    }
    setRetailReview(false);
    update({ wholesale: { ...wholesaleForm, needsReview: false } });
    setOverlay(null);
    focusField(`${ids}-wholesale`);
  }
  function removeWholesale() {
    if (values.wholesaleOnly) return;
    setRetailReview(false);
    update({ wholesale: null });
    setOverlay(null);
    focusField(`${ids}-wholesale-add`);
  }
  // After the first «Сохранить» the errors follow the fields as they are corrected.
  const setWholesaleField = (patch: Partial<WholesaleDraft>) => {
    const next = { ...wholesaleForm, ...patch };
    setWholesaleForm(next);
    if (wholesaleAttempted) setWholesaleErrors(validateWholesale(next, { requirePerContainer: requireWholesalePer }).errors);
  };
  const wsErr = (field: keyof WholesaleErrors) => wholesaleErrors[field] ? `${ids}-ws-${field}-error` : undefined;

  const unitLabel = (code: UnitDraft['code'], custom: string) => code === '' ? ''
    : code === 'other' ? custom.trim() || t('card.unitOther') : PRICE_UNIT_LABELS[locale][code];
  const errorCount = Object.keys(errors).length;
  const selectedPoints = Object.entries(values.points).filter(([, point]) => point.selected);
  const commonAmount = normalizeAmount(values.amount);
  const commonPriceText = price(commonAmount) || '—';
  const packShown = packAllowed(values.unit.code) && values.packOpen;
  const available = locations.filter((location) => !cardLocationIds.has(location.id));
  const willChange = mode.kind === 'edit' ? mode.card.offers.length : 0;
  const willCreate = mode.kind === 'edit' ? selectedPoints.filter(([id]) => !cardLocationIds.has(id)).length : selectedPoints.length;
  const disabled = busy !== null;
  const pointOffer = mode.kind === 'point' ? mode.offer : null;
  const lead = mode.kind === 'create' ? null : mode.card.lead;
  const common = mode.kind === 'point' ? mode.card.commonPrice : null;
  const title = mode.kind === 'point' ? t('card.pointTitle') : mode.kind === 'edit' ? t('card.editTitle') : draftId ? t('card.draftTitle') : t('card.createTitle');
  const err = (field: keyof CardErrors) => errors[field] ? `${ids}-${field}-error` : undefined;
  const hasOwnPrice = selectedPoints.some(([, point]) => point.ownPrice !== null);

  // ---- Full-screen steps ----
  if (view === 'newPoint') {
    const previewSellerName = derivedSellerName(newPoint.sellerName, newPoint.name);
    const sellerNameDescribedBy = [`${ids}-seller-name-hint`, previewSellerName ? `${ids}-seller-name-preview` : null].filter(Boolean).join(' ');
    return (
      <Phone>
        <Bar title={t('card.newPoint')} onBack={() => setView('form')} backLabel={t('card.backToCard')} />
        <main className="body" style={{ gap: 14 }}>
          {!seller && (
            <div className="fld">
              <label htmlFor={`${ids}-seller-name`}>{t('points.sellerName')} <span className="req">· {t('card.optionalTag')}</span></label>
              <input id={`${ids}-seller-name`} className="inp" value={newPoint.sellerName} maxLength={120} autoComplete="organization"
                aria-describedby={sellerNameDescribedBy}
                onChange={(event) => setNewPoint((current) => ({ ...current, sellerName: event.target.value }))} disabled={disabled} />
              <span className="hint" id={`${ids}-seller-name-hint`}>{t('point.sellerNameHint')}</span>
              {previewSellerName && (
                <span className="hint" id={`${ids}-seller-name-preview`} aria-live="polite">{t('point.sellerNamePreview', { name: previewSellerName })}</span>
              )}
            </div>
          )}
          <div className={desktop.fieldGrid2}>
            <div className="fld">
              <label htmlFor={`${ids}-point-type`}>{t('points.type')}</label>
              <select id={`${ids}-point-type`} className="inp" value={newPoint.type} onChange={(event) => setNewPoint((current) => ({ ...current, type: event.target.value as LocationType }))} disabled={disabled}>
                {LOCATION_TYPES.map((type) => <option key={type} value={type}>{t(`points.type.${type}`)}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor={`${ids}-point-name`}>{t('points.name')}</label>
              <input id={`${ids}-point-name`} className={`inp${newPointErrors.name ? ' er' : ''}`} value={newPoint.name} maxLength={120} autoComplete="off" autoFocus
                placeholder={t(`points.example.${newPoint.type}`)} aria-invalid={newPointErrors.name || undefined}
                aria-describedby={newPointErrors.name ? `${ids}-point-name-error` : undefined}
                onChange={(event) => { setNewPoint((current) => ({ ...current, name: event.target.value })); setNewPointErrors((current) => ({ ...current, name: false })); }} disabled={disabled} />
              {newPointErrors.name && <ErrorLine id={`${ids}-point-name-error`}>{t('points.nameRequired')}</ErrorLine>}
            </div>
          </div>
          <div className="fld">
            <AddressSuggestionInput
              id={`${ids}-point-address`}
              label={t('points.address')}
              value={newPoint.addressText}
              onChange={(addressText) => { setNewPoint((current) => ({ ...current, addressText })); setNewPointErrors((current) => ({ ...current, address: false })); }}
              selectedEntryId={newPoint.addressDirectoryEntryId}
              onSelectedEntryIdChange={(addressDirectoryEntryId) => setNewPoint((current) => ({ ...current, addressDirectoryEntryId }))}
              placeholder={t('points.addressPlaceholder')}
              hint={t('points.addressPinHint')}
              invalid={newPointErrors.address}
              describedBy={newPointErrors.address ? `${ids}-point-address-error` : undefined}
              disabled={disabled}
              required
            />
            {newPointErrors.address && <ErrorLine id={`${ids}-point-address-error`}>{t('points.addressRequired')}</ErrorLine>}
          </div>
          {isMarketLocationType(newPoint.type) && (
            <MarketLocationFields idPrefix={`${ids}-point`} value={newPointMarket} onChange={setNewPointMarket} markets={marketDirectory.markets} failed={marketDirectory.failed} disabled={disabled}
              onMarketChosen={(chosen) => {
                // only an empty address is filled with the market's address hint; it stays editable (no coordinates)
                if (newPoint.addressText.trim() === '') {
                  setNewPoint((current) => ({ ...current, addressText: chosen.addressText, addressDirectoryEntryId: null }));
                  setNewPointErrors((current) => ({ ...current, address: false }));
                }
              }} />
          )}
          <p className="c c2">{t('card.pointLater')}</p>
          {failure === 'send' && <div className="banner err" role="alert" style={{ padding: '12px 14px', borderRadius: 10 }}><p className="c c2">{t('card.sendErrorText')}</p></div>}
        </main>
        <div className="foot">
          <button type="button" className="btn btn-p lg w" onClick={() => void savePoint()} disabled={disabled}>{busy ? <><span className="spin" />{t('points.saving')}</> : t('card.savePoint')}</button>
        </div>
      </Phone>
    );
  }

  if (view === 'prices') {
    return (
      <Phone>
        <Bar title={t('card.pricesByPoint')} onBack={() => setView('form')} backLabel={t('card.backToCard')} />
        <main className={`body ${frame.list}`}>
          <div className={frame.pricesSummary}>
            <div className={frame.sourceSectionLabel}>{t('card.commonForAllPoints')}</div>
            <div className={frame.sourceTitle}>{values.title.trim() || '—'}</div>
            <div className={frame.price}>{commonPriceText}{unitLabel(values.unit.code, values.unit.custom) ? <small> / {unitLabel(values.unit.code, values.unit.custom)}</small> : null}</div>
            <p className={frame.cap}>{[photos.length > 0 ? t('card.photosCountShort', { count: photos.length }) : t('card.noPhotoShort'), values.comment.trim() ? t('card.hasCommentShort') : t('card.noCommentShort')].join(' · ')}</p>
          </div>
          {selectedPoints.map(([locationId, point]) => {
            const location = locations.find((item) => item.id === locationId);
            if (!location) return null;
            const own = point.ownPrice !== null;
            return (
              <button key={locationId} type="button" className={`${frame.editorCard}${own ? ` ${frame.editorCardHighlight}` : ''}`} style={{ position: 'relative', paddingRight: 36 }} onClick={() => setView({ pricePoint: locationId })}>
                <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="pin" size={20} /></div>
                <div className={frame.sourceBody}>
                  <div className={frame.sourceTitle}>{location.name}</div>
                  {own
                    ? <p className={frame.cap}><span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t('card.ownShort')}</span> {t('card.price')} <b className="num" style={{ color: 'var(--ink)' }}>{price(normalizeAmount(point.ownPrice ?? ''))}</b>{unitLabel(values.unit.code, values.unit.custom) ? ` / ${unitLabel(values.unit.code, values.unit.custom)}` : ''}</p>
                    : <p className={frame.cap}>{t('card.samePrice')}</p>}
                </div>
                <span className={frame.chev} style={{ right: 12 }} aria-hidden="true"><SellerIcon name="right" /></span>
              </button>
            );
          })}
          <p className={frame.cap}><Ic name="layers" className="xs" style={{ verticalAlign: -3 }} /> {t(pluralKey('card.willCreate', selectedPoints.length), { count: selectedPoints.length })}</p>
        </main>
        <div className="foot"><button type="button" className="btn btn-p lg w" onClick={() => setView('form')}>{t('card.done')}</button></div>
      </Phone>
    );
  }

  // seller-card-point-link: one of the Seller's points opens as a screen over the card; the card's form stays mounted
  // underneath, so nothing typed is lost.
  if (typeof view === 'object' && 'editPoint' in view) {
    return (
      <SellerTradingPoints
        seller={seller}
        onSellerChange={setSeller}
        editLocationId={view.editPoint}
        onClose={(result) => {
          setView('form');
          if (pointReturn?.overlay) setOverlay(pointReturn.overlay);
          if (result === 'saved') {
            setPointSaved(true);
          }
        }}
      />
    );
  }

  if (typeof view === 'object') {
    const location = locations.find((item) => item.id === view.pricePoint);
    const point = values.points[view.pricePoint];
    const setOwn = (ownPrice: string | null) => update({ points: { ...values.points, [view.pricePoint]: { selected: true, ownPrice } } });
    return (
      <Phone>
        <Bar title={location?.name ?? ''} onBack={() => setView('prices')} backLabel={t('editor.back')} />
        <main className={`body ${frame.formBody}`}>
          <div className="fld"><div className="fl">{t('card.name')}</div><div className="inp dis">{values.title.trim() || '—'}</div><span className="hint">{t('card.sharedNameHint')}</span></div>
          <div className="fld">
            <div className={frame.fieldHead}><label htmlFor={`${ids}-own`}>{t('card.price')}</label>{point?.ownPrice !== null && <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t('card.ownValue')}</span>}</div>
            <div className="inp num"><input id={`${ids}-own`} value={point?.ownPrice ?? values.amount} inputMode="decimal" autoFocus
              onChange={(event) => setOwn(acceptAmountInput(point?.ownPrice ?? values.amount, event.target.value))} aria-invalid={errors.ownPrice && point?.ownPrice !== null ? true : undefined} /><span className="c2">₸</span></div>
            {point?.ownPrice !== null && (
              <button type="button" className={`btn btn-g sm ${frame.inlineActionBtn}`} onClick={() => setOwn(null)}><Ic name="history" className="sm" />{t('card.resetCommonValue', { price: commonPriceText })}</button>
            )}
          </div>
          <div className="fld"><div className={frame.fieldHead}><div className="fl">{t('card.unit')}</div><span className={frame.cap}>{t('card.commonTag')}</span></div><div className="inp dis">{unitLabel(values.unit.code, values.unit.custom) || '—'}</div></div>
          <div className="fld"><div className={frame.fieldHead}><div className="fl">{t('photos.title')}</div><span className={frame.cap}>{t('card.commonPhotosTag', { count: photos.length })}</span></div></div>
          <div className="fld"><div className={frame.fieldHead}><div className="fl">{t('card.comment')}</div><span className={frame.cap}>{t('card.commonTag')}</span></div><div className="inp ta dis">{values.comment.trim() || '—'}</div></div>
        </main>
        <div className="foot"><button type="button" className="btn btn-p lg w" onClick={() => {
          if (point?.ownPrice !== null && normalizeAmount(point?.ownPrice ?? '') === commonAmount) setOwn(null);
          setView('prices');
        }}>{t('card.save')}</button></div>
      </Phone>
    );
  }

  if (preview !== null) {
    return (
      <CardPreviewScreen
        state={preview}
        onClose={closePreview}
        onRetry={() => void openPreview()}
        // The existing «Проверить и опубликовать»: a ChangeSet and its explicit confirmation screen; never publishes here.
        onPublish={() => { setPreview(null); void send(); }}
        onComplete={() => { closePreview(); window.setTimeout(() => void send(), 0); }}
      />
    );
  }

  // ---- The form ----
  const unitText = unitLabel(values.unit.code, values.unit.custom);
  const priceFieldLabel = unitText ? t('card.pricePerUnit', { unit: unitText }) : t('card.price');
  const titleSharedWarning = mode.kind === 'edit' && cardOffers.length > 1;
  const wholesaleCalc = formatWholesaleCalculation(wholesaleForm, wholesaleUnit, locale);
  const packPreviewVisible = Boolean(values.packAmount.trim());
  const packDescribedBy = [err('pack'), packPreviewVisible ? `${ids}-pack-preview` : null].filter(Boolean).join(' ') || undefined;

  // Desktop (>=1024px) read-only live preview (§04, §38): purely derived from local form state, triggers zero writes.
  const previewCover = photos.find((tile) => tile.status !== 'error')?.previewUrl ?? null;
  const previewTitle = pointOffer && lead
    ? `${lead.product.name}${lead.packLabel ? ` · ${lead.packLabel}` : ''}`
    : `${values.title.trim() || t('showcase.draftUntitled')}${packShown && values.packAmount.trim() ? ` · ${values.packAmount.trim()} ${PACK_UNIT_LABELS[locale][values.packUnit]}` : ''}`;
  const previewUnitText = pointOffer && lead ? (lead.price?.unit ?? '') : unitText;
  const previewPointNames = pointOffer
    ? [pointName(pointOffer.location.id, pointOffer.location.name)]
    : mode.kind === 'edit'
      ? [
        ...cardOffers.map((offer) => pointName(offer.location.id, offer.location.name)),
        ...available.filter((loc) => values.points[loc.id]?.selected).map((loc) => loc.name),
      ]
      : selectedPoints
        .map(([locationId]) => locations.find((location) => location.id === locationId)?.name)
        .filter((item): item is string => Boolean(item));
  const previewComment = pointOffer && lead ? (lead.sellerComment ?? '') : values.comment.trim();
  const livePreviewPanel = (
    <section className={`${frame.livePreviewCard} ${desktop.surfaceCard}`} aria-label={t('preview.cardTitle')} data-testid="card-live-preview">
      <div className={frame.livePreviewHead}>
        <span className={frame.livePreviewHeadLabel}>
          <SellerIcon name="eye" size={18} />
          <span>{t('preview.cardTitle')}</span>
        </span>
      </div>
      <span className={frame.livePreviewBadge} data-testid="card-live-preview-badge">
        <SellerIcon name="clock" size={14} />
        {t('actuality.afterPublication')}
      </span>
      <p className={frame.cap}>
        {mode.kind === 'create' ? t('preview.statusDraft') : t('preview.statusChange')}
      </p>
      <div className={frame.livePreviewRow}>
        {previewCover ? <Thumb photoUrl={previewCover} size={72} radius={8} /> : null}
        <div className={frame.livePreviewBody}>
          <h2 className={frame.livePreviewTitle}>{previewTitle}</h2>
          {values.wholesaleOnly ? (
            values.wholesale
              ? <WholesaleLine offer={wholesaleShown(values.wholesale)} size="md" />
              : <span className={frame.cap}>{t('wholesale.only')}</span>
          ) : (
            <div className={frame.livePreviewPrice}>
              {commonAmount ? `${formatAmount(commonAmount)} ₸` : '—'}
              {previewUnitText ? <small> / {previewUnitText}</small> : null}
            </div>
          )}
          {!values.wholesaleOnly && values.wholesale && (
            <WholesaleLine offer={wholesaleShown(values.wholesale)} size="sm" />
          )}
          {!previewCover && <p className={frame.cap}>{t('preview.noPhotoCompact')}</p>}
        </div>
      </div>
      <div className={frame.livePreviewSection}>
        <div className={frame.livePreviewLine}>
          <SellerIcon name="pin" size={16} />
          <span className={frame.livePreviewLineBody}>
            {previewPointNames.length > 0 ? previewPointNames.join(', ') : t('card.pointsNone')}
          </span>
        </div>
        {previewComment && (
          <p className={frame.cap}>{previewComment}</p>
        )}
      </div>
      <p className={frame.cap}>{t('seller.offerAfterConfirm')}</p>
    </section>
  );

  return (
    <Phone layout="split">
      <Bar title={title} onBack={requestClose} backDisabled={busy === 'send'} backLabel={busy === 'send' ? t('card.backDisabledSending') : t('editor.back')} />
      <main className={`body ${frame.formBody}`} style={{ opacity: busy === 'send' ? 0.55 : 1 }} aria-busy={busy === 'send'}>
        <DesktopSplit
          sideLabel={t('preview.cardTitle')}
          className={desktop.cardEditorSplit}
          mainClassName={desktop.formCardMain}
          sideClassName={frame.desktopOnlySide}
          desktopOnlySide
          side={livePreviewPanel}
          main={(
            <>
        {failure && failure !== 'noChanges' && (
          <div className={`${frame.notice} ${frame.noticeErr} ${frame.task}`} role="alert">
            <div>
              <SellerIcon name="alert" size={20} />
              <div className={frame.taskText}>
                <b>{failure === 'conflict' ? t('card.changedElsewhere') : failure === 'draft' ? t('card.draftError') : t('card.sendError')}</b>
                {failure === 'send' && <p>{t('card.sendErrorText')}</p>}
              </div>
            </div>
            {failure === 'conflict' && (
              <button type="button" className="btn btn-o sm" style={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => onReload(values, currentPhotoIds)}><SellerIcon name="refresh" size={18} />{t('card.reload')}</button>
            )}
          </div>
        )}
        {failure === 'noChanges' && (
          <div className={frame.sourceNotice} role="alert"><SellerIcon name="alert" size={18} /><p>{t('card.noChanges')}</p></div>
        )}
        {attempted && errorCount > 0 && (
          <div className={`${frame.notice} ${frame.noticeErr}`} role="alert">
            <SellerIcon name="alert" size={20} />
            <div className={frame.taskText}><b>{t(pluralKey('card.summary', errorCount), { count: errorCount })}</b><p>{t('card.summaryHint')}</p></div>
          </div>
        )}

        {pointOffer && lead ? (
          <>
            <div className={frame.pointNotice}>
              <SellerIcon name="pin" size={20} />
              <p className={frame.pointNoticeText}>{t('card.pointOnly', { name: pointName(pointOffer.location.id, pointOffer.location.name), count: cardOffers.length - 1 })}</p>
              <PointEditLabel label={editLabel(pointOffer.location.id, pointOffer.location.name)} focusKey={`point-only:${pointOffer.location.id}`} onClick={() => editPoint(pointOffer.location.id, `point-only:${pointOffer.location.id}`)} disabled={disabled} />
            </div>
            <div className="fld"><div className="fl">{t('card.name')}</div><div className="inp dis">{lead.product.name}{lead.packLabel ? ` · ${lead.packLabel}` : ''}</div><span className="hint">{t('card.shared')}</span></div>
            <div className={frame.priceGrid}>
              <div className="fld">
                <div className={frame.fieldHead}><label htmlFor={`${ids}-price`}>{lead.price?.unit ? t('card.pricePerUnit', { unit: lead.price.unit }) : t('card.price')}</label></div>
                <div className={`inp num${errors.price ? ' er' : ''}`}>
                  <input id={`${ids}-price`} value={values.amount} onChange={(event) => update({ amount: acceptAmountInput(values.amount, event.target.value) })} inputMode="decimal" autoComplete="off"
                    aria-invalid={errors.price ? true : undefined} aria-describedby={[err('price'), `${ids}-price-previous`].filter(Boolean).join(' ')} disabled={disabled} />
                  <span className="c2">₸</span>
                </div>
                {pointOffer.priceOwn && <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t('card.ownPrice')}</span>}
                {pointOffer.price && <span className="hint" id={`${ids}-price-previous`}>{t('card.pricePrevious', { price: price(pointOffer.price.amount) })}</span>}
                {errors.price && <ErrorLine id={err('price')}>{t(errors.price)}</ErrorLine>}
              </div>
              <div className="fld"><div className="fl">{t('card.unit')}</div><div className="inp dis"><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{lead.price?.unit ?? '—'}</span><Ic name="down" className="c2" /></div></div>
            </div>
            {values.wholesale && (
              <div className="fld"><div className="fl">{t('wholesale.title')}</div><div className="inp dis" style={{ height: 'auto', padding: '10px 14px' }}><WholesaleLine offer={wholesaleShown(values.wholesale)} size="md" /></div></div>
            )}
            {pointOffer.priceOwn && common && (
              <button type="button" className={`btn btn-g sm ${frame.inlineActionBtn}`} onClick={() => void send(true)} disabled={disabled}>
                <Ic name="history" className="sm" />{t('card.resetPrice', { price: price(common) })}
              </button>
            )}
            <div className="fld"><div className="fl">{t('card.comment')} <span className="req">· {t('card.optionalTag')}</span></div><div className="inp ta dis" style={{ minHeight: 64 }}>{lead.sellerComment ?? t('showcase.noComment')}</div></div>
          </>
        ) : (
          <>
            <div ref={titleFieldRef} className="fld" style={{ position: 'relative', scrollMarginTop: 12 }}>
              <label htmlFor={`${ids}-title`}>{t('card.name')}</label>
              <input
                id={`${ids}-title`}
                className={`inp${errors.title ? ' er' : ''}`}
                value={values.title}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={onTitleKey}
                onBlur={() => { setTitleFocused(false); titleTouchRef.current = false; }}
                onFocus={() => setTitleFocused(true)}
                onPointerDown={(event) => { titleTouchRef.current = event.pointerType === 'touch'; }}
                placeholder={t('card.namePlaceholder')}
                maxLength={80}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={suggestOpen}
                aria-controls={suggestOpen ? `${ids}-suggestions` : undefined}
                aria-activedescendant={suggestOpen && activeSuggestion >= 0 ? `${ids}-suggestion-${activeSuggestion}` : undefined}
                aria-invalid={errors.title ? true : undefined}
                aria-describedby={[err('title'), titleSharedWarning ? `${ids}-title-shared` : null].filter(Boolean).join(' ') || undefined}
                disabled={disabled}
              />
              {suggestOpen && (
                <ul id={`${ids}-suggestions`} role="listbox" aria-label={t('card.suggestions')}
                  style={{
                    position: 'absolute', top: 78, left: 0, right: 0, zIndex: 40, margin: 0, padding: '4px 0', listStyle: 'none',
                    background: 'var(--bg-sheet)', border: '1px solid var(--hairline-strong)', borderRadius: 14, boxShadow: 'var(--shadow-md)',
                    maxHeight: 'min(260px, 42dvh)', overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch',
                  }}>
                  {suggestions.map((suggestion, index) => (
                    <li key={suggestion.id} id={`${ids}-suggestion-${index}`} role="option" aria-selected={index === activeSuggestion} className="li"
                      ref={index === activeSuggestion ? revealSuggestion : undefined}
                      style={{ minHeight: 48, padding: '8px 12px', cursor: 'pointer', background: index === activeSuggestion ? 'var(--primary-soft)' : undefined }}
                      onMouseDown={(event) => { event.preventDefault(); chooseSuggestion(suggestion); }}>
                      <Ic name="search" className="c2 sm" /><div className="mid"><div className="ts" style={{ display: 'block', overflowWrap: 'anywhere' }}>{suggestion.name}</div></div>
                    </li>
                  ))}
                </ul>
              )}
              {titleSharedWarning && <span className="hint" id={`${ids}-title-shared`}>{t('card.sharedAllHint')}</span>}
              {errors.title && <ErrorLine id={err('title')}>{t(errors.title)}</ErrorLine>}
            </div>

            <div
              className={desktop.priceUnitPackRow}
              data-has-pack={packShown && !values.wholesaleOnly ? 'true' : undefined}
            >
              <div className={values.wholesaleOnly ? frame.priceGridSingle : frame.priceGrid}>
                {!values.wholesaleOnly && (
                  <div className="fld">
                    <label htmlFor={`${ids}-price`}>{priceFieldLabel}</label>
                    <div className={`inp num${errors.price ? ' er' : ''}`}>
                      <input id={`${ids}-price`} value={values.amount} onChange={(event) => update({ amount: acceptAmountInput(values.amount, event.target.value) })} inputMode="decimal" autoComplete="off"
                        placeholder={t('card.pricePlaceholder')} aria-invalid={errors.price ? true : undefined}
                        aria-describedby={[err('price'), mode.kind === 'edit' ? `${ids}-price-previous` : ''].filter(Boolean).join(' ') || undefined} disabled={disabled} />
                      <span className="c2">₸</span>
                    </div>
                    {mode.kind === 'edit' && mode.card.commonPrice && <span className="hint" id={`${ids}-price-previous`}>{t('card.pricePrevious', { price: price(mode.card.commonPrice) })}</span>}
                    {errors.price && <ErrorLine id={err('price')}>{t(errors.price)}</ErrorLine>}
                  </div>
                )}
                <div className="fld">
                  <label htmlFor={`${ids}-unit`}>{t('card.unit')}</label>
                  <button id={`${ids}-unit`} type="button" className={`inp${errors.unit && values.unit.code === '' ? ' er' : ''}${overlay === 'unit' ? ' foc' : ''}`}
                    aria-haspopup="dialog" aria-invalid={errors.unit && values.unit.code === '' ? true : undefined}
                    aria-describedby={errors.unit && values.unit.code === '' ? err('unit') : undefined} onClick={() => setOverlay('unit')} disabled={disabled}>
                    <span style={{ flex: 1, textAlign: 'left', minWidth: 0, overflowWrap: 'anywhere' }} className={unitText ? undefined : 'c2'}>{unitText || t('card.unitChoose')}</span><Ic name="down" className="c2" />
                  </button>
                  {errors.unit && values.unit.code === '' && <ErrorLine id={err('unit')}>{t(errors.unit)}</ErrorLine>}
                </div>
              </div>

              {values.unit.code === 'other' && (
                <div className="fld">
                  <label htmlFor={`${ids}-custom`}>{t('card.customUnit')}</label>
                  <input id={`${ids}-custom`} className={`inp${errors.unit ? ' er' : ''}`} value={values.unit.custom} maxLength={20} autoComplete="off"
                    placeholder={t('card.customUnitPlaceholder')} onChange={(event) => update({ unit: { code: 'other', custom: event.target.value } })}
                    aria-invalid={errors.unit ? true : undefined} aria-describedby={[err('unit'), `${ids}-custom-hint`].filter(Boolean).join(' ')} disabled={disabled} />
                  <span className="hint" id={`${ids}-custom-hint`}>{t('card.customUnitRule')}</span>
                  {errors.unit && <ErrorLine id={err('unit')}>{t(errors.unit)}</ErrorLine>}
                </div>
              )}

              {packAllowed(values.unit.code) && (packShown ? (
                <div className="fld" role="group" aria-labelledby={`${ids}-pack-label`}>
                  <label id={`${ids}-pack-label`} htmlFor={`${ids}-pack`}>{t('card.pack')} <span className="req">· {t('card.optionalTag')}</span></label>
                  <div className={frame.inlinePair}>
                    <input id={`${ids}-pack`} className={`inp num${errors.pack ? ' er' : ''}`} value={values.packAmount} onChange={(event) => update({ packAmount: event.target.value })}
                      inputMode="decimal" autoComplete="off" aria-label={t('card.packAmount')} aria-invalid={errors.pack ? true : undefined} aria-describedby={packDescribedBy} disabled={disabled} />
                    <select className="inp" aria-label={t('card.packUnit')} aria-describedby={packDescribedBy} value={values.packUnit} onChange={(event) => update({ packUnit: event.target.value as PackUnit })} disabled={disabled}>
                      {PACK_UNITS.map((unit) => <option key={unit} value={unit}>{PACK_UNIT_LABELS[locale][unit]}</option>)}
                    </select>
                  </div>
                  {packPreviewVisible && (
                    <span className="hint" id={`${ids}-pack-preview`} aria-live="polite">{t('card.packPreview', { name: `${values.title.trim() || '…'} · ${values.packAmount.trim()} ${PACK_UNIT_LABELS[locale][values.packUnit]}`, price: `${values.wholesaleOnly ? (price(normalizeAmount(values.wholesale?.amount ?? '')) || '—') : commonPriceText} / ${values.unit.code === 'package' ? PRICE_UNIT_LABELS[locale].package : PRICE_UNIT_LABELS[locale].piece}` })}</span>
                  )}
                  {errors.pack && <ErrorLine id={err('pack')}>{t(errors.pack)}</ErrorLine>}
                </div>
              ) : (
                <button type="button" className="btn btn-g sm" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 44 }} onClick={() => update({ packOpen: true })} disabled={disabled}>
                  <SellerIcon name="plus" size={18} />{t('card.packAdd')}
                </button>
              ))}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={values.wholesaleOnly}
              className={frame.editorCard}
              data-testid="wholesale-only-switch"
              onClick={toggleWholesaleOnly}
              disabled={disabled}
            >
              <div style={{ flex: '1 1 8rem', minWidth: 0 }}>
                <div className={frame.sourceTitle}>{t('wholesale.only')}</div>
                <p className={frame.sourceHint}>{t('wholesale.onlyHint')}</p>
              </div>
              <span className={`sw${values.wholesaleOnly ? ' on' : ''}`} aria-hidden="true" />
            </button>

            {values.wholesale ? (
              <div className="fld" data-testid="wholesale-row">
                <div className="fl" id={`${ids}-wholesale-label`}>{t('wholesale.title')}</div>
                <div className={`${frame.wholesaleCard}${values.wholesale.needsReview || errors.wholesale ? ` ${frame.editorCardError}` : ''}`}>
                  <div style={{ flex: '1 1 8rem', minWidth: 0 }}><WholesaleLine offer={wholesaleShown(values.wholesale)} size="md" /></div>
                  <button id={`${ids}-wholesale`} type="button" className="btn btn-g sm" style={{ minHeight: 44 }} onClick={openWholesale} disabled={disabled}
                    aria-haspopup="dialog" aria-describedby={[`${ids}-wholesale-label`, values.wholesale.needsReview || errors.wholesale ? err('wholesale') ?? `${ids}-wholesale-error` : ''].filter(Boolean).join(' ')}>
                    {values.wholesale.needsReview ? t('wholesale.review') : t('wholesale.change')}
                  </button>
                </div>
                {values.wholesale.needsReview
                  ? <ErrorLine id={`${ids}-wholesale-error`}>{wholesaleReviewText(values.wholesale)}</ErrorLine>
                  : errors.wholesale && <ErrorLine id={err('wholesale')}>{t(errors.wholesale)}</ErrorLine>}
              </div>
            ) : values.wholesaleOnly ? (
              <div className="fld" data-testid="wholesale-row">
                <div className="fl" id={`${ids}-wholesale-label`}>{t('wholesale.title')}</div>
                <button id={`${ids}-wholesale`} type="button" className={`${frame.editorCard}${errors.wholesale ? ` ${frame.editorCardError}` : ''}`}
                  onClick={openWholesale} disabled={disabled} aria-haspopup="dialog" aria-describedby={err('wholesale')}>
                  <div className={frame.sourceIcon} aria-hidden="true"><SellerIcon name="plus" size={20} /></div>
                  <div className={frame.sourceBody}><div className={frame.sourceTitle} style={{ color: 'var(--primary-text)' }}>{t('wholesale.set')}</div></div>
                </button>
                {errors.wholesale && <ErrorLine id={err('wholesale')}>{t(errors.wholesale)}</ErrorLine>}
              </div>
            ) : values.unit.code !== '' && (
              <button id={`${ids}-wholesale-add`} type="button" className="btn btn-g sm" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 44 }} onClick={openWholesale} disabled={disabled} aria-haspopup="dialog">
                <SellerIcon name="plus" size={18} />{t('wholesale.add')}
              </button>
            )}

            {mode.kind === 'create' && (
              <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }} id={`${ids}-points`} tabIndex={-1}>
                <span className="lbl">{t('card.points')}</span>
                {selectedPoints.length === 0 ? (
                  <button type="button" className={`${frame.editorCard}${errors.points ? ` ${frame.editorCardError}` : ''}`}
                    onClick={() => (locations.length === 0 ? setView('newPoint') : setOverlay('points'))} disabled={disabled} aria-describedby={err('points')}>
                    <div className={frame.sourceIcon} aria-hidden="true"><SellerIcon name="plus" size={20} /></div>
                    <div className={frame.sourceBody}>
                      <div className={frame.sourceTitle} style={{ color: 'var(--primary-text)' }}>{locations.length === 0 ? t('card.pointAdd') : t('card.pointsSelectAction')}</div>
                      <p className={frame.sourceHint}>{locations.length === 0 ? t('card.pointsNone') : t('card.pointsChoose')}</p>
                    </div>
                  </button>
                ) : (
                  <button type="button" className={`${frame.editorCard}${pointAdded ? ` ${frame.editorCardHighlight}` : ''}`} style={{ position: 'relative', paddingRight: 36 }} onClick={() => setOverlay('points')} disabled={disabled}>
                    <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="pin" size={20} /></div>
                    <div className={frame.sourceBody}>
                      <div className={frame.sourceTitle}>{selectedPoints.length === 1
                        ? locations.find((location) => location.id === selectedPoints[0]![0])?.name
                        : t('card.pointsSelectedOf', { selected: selectedPoints.length, total: locations.length })}</div>
                      <p className={frame.sourceHint}>{selectedPoints.length === 1
                        ? (pointAdded ? t('card.pointNewSelected') : locations.length === 1 ? t('card.pointAutoShort') : locations.find((location) => location.id === selectedPoints[0]![0])?.addressText)
                        : selectedPoints.map(([id]) => locations.find((location) => location.id === id)?.name).filter(Boolean).join(' · ')}</p>
                    </div>
                    <span className={frame.chev} style={{ right: 12 }} aria-hidden="true"><SellerIcon name="right" /></span>
                  </button>
                )}
                {errors.points && <div className="fld"><ErrorLine id={err('points')}>{t(errors.points)}</ErrorLine></div>}
                {selectedPoints.length > 0 && (
                  <p className={frame.cap}><Ic name="layers" className="xs" style={{ verticalAlign: -3 }} /> {t(pluralKey('card.willCreate', selectedPoints.length), { count: selectedPoints.length })}</p>
                )}
                {selectedPoints.length > 1 && !values.wholesaleOnly && (
                  <button type="button" className="btn btn-g sm" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 44 }} onClick={() => setView('prices')} disabled={disabled}>
                    {hasOwnPrice ? t('card.pricesHasOwn') : t('card.setPrices')}
                  </button>
                )}
                {errors.ownPrice && <div className="fld"><ErrorLine>{t(errors.ownPrice)}</ErrorLine></div>}
              </section>
            )}

            {mode.kind === 'edit' && (
              <section className={frame.editPointsCard} id={`${ids}-points`} tabIndex={-1}>
                <div className={frame.sourceTitle}>{cardOffers.length > 1 && !values.wholesaleOnly ? t('card.alsoChange') : t('card.points')}</div>
                {cardOffers.map((offer) => {
                  const checked = values.wholesaleOnly ? true : (values.applyPrice[offer.id] ?? true);
                  const now = offer.price?.amount ?? null;
                  const changing = !values.wholesaleOnly && checked && now && commonAmount && Number(now) !== Number(commonAmount);
                  const wsAmount = values.wholesale ? normalizeAmount(values.wholesale.amount) : offer.wholesale?.amount ?? '';
                  return (
                    <label key={offer.id} className={frame.editPointRow} style={{ cursor: cardOffers.length > 1 && !values.wholesaleOnly ? 'pointer' : 'default' }}>
                      <Check checked={checked} onChange={(next) => update({ applyPrice: { ...values.applyPrice, [offer.id]: next } })} label={pointName(offer.location.id, offer.location.name)} disabled={disabled || cardOffers.length === 1 || values.wholesaleOnly} />
                      <div className={frame.editPointMain}>
                        <div className={frame.sourceTitle}>{pointName(offer.location.id, offer.location.name)}</div>
                        {values.wholesaleOnly ? (
                          <p className={`${frame.cap} num`}>{wsAmount ? `${price(wsAmount)} · ${t('offer.wholesaleTag')}` : t('wholesale.only')}</p>
                        ) : !checked && offer.priceOwn ? (
                          <p className={`${frame.cap} num`}><span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>{t('card.ownPriceKept', { price: price(now) })}</span> {t('card.notChangedTag')}</p>
                        ) : (
                          <p className={`${frame.cap} num`}>{changing ? `${formatAmount(now!)} → ${price(commonAmount)}` : now ? price(now) : (commonAmount ? price(commonAmount) : t('wholesale.only'))}</p>
                        )}
                      </div>
                      <PointEditLabel label={editLabel(offer.location.id, offer.location.name)} focusKey={`offer:${offer.id}`} onClick={() => editPoint(offer.location.id, `offer:${offer.id}`)} disabled={disabled} />
                    </label>
                  );
                })}
                {available.length > 0 && (
                  <>
                    <div className={frame.sourceSectionLabel} style={{ marginTop: 8 }}>{t('card.addToPoints')}</div>
                    {available.map((location) => (
                      <label key={location.id} className={frame.editPointRow} style={{ cursor: 'pointer' }}>
                        <Check checked={values.points[location.id]?.selected ?? false} onChange={(next) => togglePoint(location.id, next)} label={location.name} disabled={disabled} />
                        <div className={frame.editPointMain}><div className={frame.sourceTitle}>{location.name}</div><p className={frame.cap}>{location.addressText}</p></div>
                        <PointEditLabel label={t('points.editNamed', { name: location.name })} focusKey={`location:${location.id}`} onClick={() => editPoint(location.id, `location:${location.id}`)} disabled={disabled} />
                      </label>
                    ))}
                  </>
                )}
                {errors.points && <ErrorLine>{t(errors.points)}</ErrorLine>}
                <p className={frame.cap}>
                  {t(pluralKey('card.willChange', willChange), { count: willChange })}
                  {willCreate > 0 && <> · {t(pluralKey('card.willCreate', willCreate), { count: willCreate })}</>}
                </p>
              </section>
            )}

            <div id={`${ids}-photos`}>
              <PhotoField tiles={photos} setTiles={(next) => { setPhotos(next); setPhotoBlock(null); setFailure(null); }} disabled={disabled} blockedMessage={photoBlock ?? undefined} addInputId={`${ids}-photo-add`} />
            </div>

            <div className="fld">
              <label className="fl" htmlFor={`${ids}-comment`}>{t('card.comment')} <span className="req">· {t('card.optionalTag')}</span></label>
              <div className="inp ta" style={{ flexDirection: 'column', gap: 8 }}>
                <textarea id={`${ids}-comment`} value={values.comment} onChange={(event) => update({ comment: event.target.value })} maxLength={500} rows={2}
                  placeholder={t('card.commentPlaceholder')} disabled={disabled} style={{ width: '100%', resize: 'none' }} />
              </div>
              <CommentTranslationAssist enabled={commentTranslationEnabled} comment={values.comment} />
            </div>

            {draftId && (
              <button type="button" className="btn btn-g sm" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 44, color: 'var(--danger)' }} onClick={() => setOverlay('deleteDraft')} disabled={disabled}>
                <Ic name="trash" className="sm" />{t('card.deleteDraft')}
              </button>
            )}
          </>
        )}
            </>
          )}
        />
      </main>

      {pointAdded && <Toast bottom={isCreate ? 150 : 96}>{t('card.pointAdded')}</Toast>}
      {pointSaved && <Toast bottom={isCreate ? 150 : 96}>{t('card.pointSaved')}</Toast>}

      <div className={`foot ${desktop.editorFoot}`}>
        {busy === 'send' ? (
          <>
            <button type="button" className="btn btn-p lg w" aria-disabled="true"><span className="spin" />{t('card.sending')}</button>
            <p className="c" style={{ textAlign: 'center' }}>{t('card.sendingWait')}</p>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-p lg w" onClick={() => void send()} disabled={disabled}>
              {failure === 'send' ? <><Ic name="refresh" className="sm" />{t('editor.retry')}</> : isCreate ? t('card.review') : t('card.reviewEdit')}
            </button>
            {(!isPoint && previewCheck.ok) || isCreate ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {!isPoint && previewCheck.ok && (
                  <button type="button" className="btn btn-o" style={{ flex: '1 1 8rem', minHeight: 44, WebkitUserSelect: 'none', userSelect: 'none' }}
                    onClick={() => void openPreview()} disabled={disabled} data-testid="preview-open">
                    <Ic name="eye" className="sm" />{t('preview.future')}
                  </button>
                )}
                {isCreate && (
                  <button type="button" className="btn btn-g" style={{ flex: '1 1 8rem', minHeight: 44 }}
                    onClick={() => void saveDraft()} disabled={disabled}>
                    {busy === 'draft' ? t('card.savingDraft') : t('card.saveDraft')}
                  </button>
                )}
              </div>
            ) : null}
            {!isPoint && !previewCheck.ok && (
              <p className="c c2" role="status" style={{ margin: 0, WebkitUserSelect: 'none', userSelect: 'none' }} data-testid="preview-reason">
                {previewReason()}
              </p>
            )}
          </>
        )}
      </div>

      {overlay === 'unit' && (
        <Sheet title={t('card.unit')} onClose={() => setOverlay(null)} closeLabel={t('showcase.closeNotice')}>
          <div
            role="radiogroup"
            aria-label={t('card.unit')}
            style={{ display: 'flex', flexDirection: 'column' }}
            onKeyDown={(event) => {
              const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
              const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (currentIndex < 0) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                event.preventDefault();
                buttons[(currentIndex + 1) % buttons.length]?.focus();
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                event.preventDefault();
                buttons[(currentIndex - 1 + buttons.length) % buttons.length]?.focus();
              } else if (event.key === 'Home') {
                event.preventDefault();
                buttons[0]?.focus();
              } else if (event.key === 'End') {
                event.preventDefault();
                buttons[buttons.length - 1]?.focus();
              }
            }}
          >
            {UNIT_CODES.map((code) => {
              const selected = values.unit.code === code;
              return (
                <button key={code} type="button" className="li" role="radio" aria-checked={selected} onClick={() => chooseUnit(code)}
                  data-autofocus={selected || (values.unit.code === '' && code === 'kg') ? true : undefined}>
                  <div className="mid"><div className="ts">{t(`card.unitName.${code}`)}</div></div>
                  {selected && <SellerIcon name="check" size={20} className="pt" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </Sheet>
      )}

      {overlay === 'wholesale' && (
        <Sheet title={t('wholesale.title')} onClose={() => setOverlay(null)} closeLabel={t('showcase.closeNotice')}>
          {values.wholesaleOnly && (
            <div className="fld">
              <label htmlFor={`${ids}-ws-unit`}>{t('card.unit')}</label>
              <button id={`${ids}-ws-unit`} type="button" className="inp" aria-haspopup="dialog" onClick={() => setOverlay('unit')} disabled={disabled}>
                <span style={{ flex: 1, textAlign: 'left', minWidth: 0, overflowWrap: 'anywhere' }}>{unitText || t('card.unitChoose')}</span>
                <Ic name="down" className="c2" />
              </button>
            </div>
          )}
          <div className="fld">
            <label htmlFor={`${ids}-ws-amount`}>{wholesaleUnit ? t('wholesale.pricePerUnit', { unit: wholesaleUnit }) : t('wholesale.price')}</label>
            <div className={`inp num${wholesaleErrors.amount ? ' er' : ''}`}>
              <input id={`${ids}-ws-amount`} data-autofocus value={wholesaleForm.amount} inputMode="decimal" autoComplete="off"
                onChange={(event) => setWholesaleField({ amount: acceptAmountInput(wholesaleForm.amount, event.target.value) })}
                aria-invalid={wholesaleErrors.amount ? true : undefined} aria-describedby={[wsErr('amount'), `${ids}-ws-amount-hint`].filter(Boolean).join(' ')} />
              <span className="c2" style={{ whiteSpace: 'nowrap' }}>₸{wholesaleBasis ? ` ${wholesaleBasis}` : ''}</span>
            </div>
            <span className="hint" id={`${ids}-ws-amount-hint`}>{t(values.wholesaleOnly ? 'wholesale.onlyPriceHint' : 'wholesale.priceHint')}</span>
            {wholesaleErrors.amount && <ErrorLine id={wsErr('amount')}>{t(wholesaleErrors.amount)}</ErrorLine>}
          </div>
          <div className="fld">
            <div className="fl" id={`${ids}-ws-batch-label`}>{t('wholesale.batch')}</div>
            <div className={frame.inlinePair}>
              <input id={`${ids}-ws-batch`} className={`inp num${wholesaleErrors.batch ? ' er' : ''}`} value={wholesaleForm.batchCount} inputMode="numeric" autoComplete="off" maxLength={4}
                onChange={(event) => setWholesaleField({ batchCount: event.target.value.replace(/\D/g, '') })}
                aria-label={t('wholesale.batchCount')} aria-invalid={wholesaleErrors.batch ? true : undefined} aria-describedby={wsErr('batch')} />
              <select className={`inp${wholesaleErrors.batch && wholesaleForm.container === '' ? ' er' : ''}`} aria-label={t('wholesale.container')} value={wholesaleForm.container}
                onChange={(event) => setWholesaleField({ container: event.target.value as WholesaleContainer | '' })} aria-describedby={wsErr('batch')}>
                {wholesaleForm.container === '' && <option value="">—</option>}
                {WHOLESALE_LISTED_CONTAINERS.map((container) => <option key={container} value={container}>{containerLabel(container)}</option>)}
                {wholesaleUnit && <option value="unit">{containerLabel('unit')}</option>}
                <option value="other">{containerLabel('other')}</option>
              </select>
            </div>
            {wholesaleErrors.batch && <ErrorLine id={wsErr('batch')}>{t(wholesaleErrors.batch)}</ErrorLine>}
          </div>
          {wholesaleForm.container === 'other' && (
            <div className="fld">
              <label htmlFor={`${ids}-ws-containerText`}>{t('wholesale.containerText')}</label>
              <input id={`${ids}-ws-containerText`} className={`inp${wholesaleErrors.containerText ? ' er' : ''}`} value={wholesaleForm.containerText} maxLength={20} autoComplete="off"
                placeholder={t('wholesale.containerTextPlaceholder')} onChange={(event) => setWholesaleField({ containerText: event.target.value })}
                aria-invalid={wholesaleErrors.containerText ? true : undefined} aria-describedby={wsErr('containerText')} />
              {wholesaleErrors.containerText && <ErrorLine id={wsErr('containerText')}>{t(wholesaleErrors.containerText)}</ErrorLine>}
            </div>
          )}
          {wholesaleForm.container !== 'unit' && wholesaleForm.container !== '' && (
            <div className="fld">
              <label htmlFor={`${ids}-ws-perContainer`}>
                {perContainerLabel(wholesaleForm)}
                {values.wholesaleOnly && <> <span className="req">· {t('wholesale.optional')}</span></>}
              </label>
              <div className={`inp num${wholesaleErrors.perContainer ? ' er' : ''}`}>
                <input id={`${ids}-ws-perContainer`} value={wholesaleForm.perContainer} inputMode="decimal" autoComplete="off"
                  onChange={(event) => setWholesaleField({ perContainer: acceptAmountInput(wholesaleForm.perContainer, event.target.value) })}
                  aria-invalid={wholesaleErrors.perContainer ? true : undefined} aria-describedby={[wsErr('perContainer'), wholesaleCalc ? `${ids}-ws-calc` : null].filter(Boolean).join(' ') || undefined} />
                <span className="c2">{wholesaleUnit}</span>
              </div>
              {wholesaleCalc && (
                <p id={`${ids}-ws-calc`} className="c" aria-live="polite" data-testid="wholesale-calc-summary" style={{ margin: 0, fontWeight: 500, color: 'var(--ink)' }}>{wholesaleCalc}</p>
              )}
              {wholesaleErrors.perContainer && <ErrorLine id={wsErr('perContainer')}>{t(wholesaleErrors.perContainer)}</ErrorLine>}
            </div>
          )}
          {validateWholesale(wholesaleForm, { requirePerContainer: requireWholesalePer }).input && (
            <p className="c c2" data-testid="wholesale-buyer-sees">{t('wholesale.buyerSees', { text: wholesaleBatchText(wholesaleForm) })}</p>
          )}
          <button type="button" className="btn btn-p lg w" onClick={saveWholesale}>{t('wholesale.save')}</button>
          {values.wholesale && !values.wholesaleOnly && (
            <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={removeWholesale}>{t('wholesale.remove')}</button>
          )}
        </Sheet>
      )}

      {overlay === 'points' && (
        <Sheet title={t('card.points')} onClose={() => setOverlay(null)} closeButton={false}>
          {locations.length > 1 && <p className="c c2">{t('card.pointsChoose')}</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {locations.length > 1 && (
              <label className="li" style={{ borderBottom: '1px solid var(--line)', cursor: 'pointer' }}>
                <Check checked={selectedPoints.length === locations.length} indeterminate={selectedPoints.length > 0 && selectedPoints.length < locations.length}
                  onChange={(next) => toggleAllPoints(next)} label={t('card.pointsAll')} />
                <div className="mid"><div className="ts">{t('card.pointsAll')}</div></div>
                <span className="c num">{selectedPoints.length === 0 ? locations.length : t('card.pointsSelectedOf', { selected: selectedPoints.length, total: locations.length })}</span>
              </label>
            )}
            {locations.map((location) => (
              <div key={location.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <label className="li" style={{ cursor: 'pointer' }}>
                  <Check checked={values.points[location.id]?.selected ?? false} onChange={(next) => togglePoint(location.id, next)} label={location.name} />
                  <div className="mid"><div className="ts">{location.name}</div><p className="c">{location.addressText}</p></div>
                </label>
                <button
                  type="button"
                  className="btn btn-g sm"
                  data-point-edit-focus={`point-sheet:${location.id}`}
                  data-testid={`point-sheet-edit-${location.id}`}
                  style={{ alignSelf: 'flex-start', minHeight: 44, padding: '0 8px', marginLeft: 32, color: 'var(--primary-text)' }}
                  onClick={() => editPoint(location.id, `point-sheet:${location.id}`, 'points')}
                >
                  <Ic name="pencil" className="sm" />{t('card.editPointDetails')}
                </button>
              </div>
            ))}
          </div>
          {locations.length > 0 && (
            <p className="c c2" style={{ margin: 0 }}>{t('card.editPointSharedNote')}</p>
          )}
          {locations.length === 1 && values.points[locations[0]!.id]?.selected && (
            <div className="banner gray" style={{ padding: '10px 12px', borderRadius: 10, flexDirection: 'row', gap: 8 }}><Ic name="info" className="sm c2" /><p className="c c2">{t('card.pointAuto')}</p></div>
          )}
          {(selectedPoints.length === 0 || locations.length === 1) && (
            <button type="button" className="li" style={{ color: 'var(--primary-text)' }} onClick={() => { setOverlay(null); setView('newPoint'); }}>
              <Ic name="plus" /><div className="mid"><div className="ts">{t('card.pointAdd')}</div></div>
            </button>
          )}
          {selectedPoints.length > 1 ? (
            <div className="banner soft" style={{ padding: '10px 12px', borderRadius: 10, gap: 4 }}>
              <div className="ts"><Ic name="layers" className="sm" style={{ verticalAlign: -4 }} /> {t(pluralKey('card.willCreate', selectedPoints.length), { count: selectedPoints.length })}</div>
              <p className="c c2">{selectedPoints.length === locations.length ? t('card.perPointEach') : t('card.sameDataAll')}</p>
            </div>
          ) : selectedPoints.length === 1 ? (
            <p className="t" style={{ fontWeight: 500 }}><Ic name="layers" className="sm" style={{ verticalAlign: -4 }} /> {t(pluralKey('card.willCreate', 1), { count: 1 })}</p>
          ) : null}
          {selectedPoints.length > 1 && !values.wholesaleOnly && (
            <button type="button" className="btn btn-g sm" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={() => { setOverlay(null); setView('prices'); }}>{t('card.setPrices')}</button>
          )}
          <button type="button" className={`btn btn-p lg w${selectedPoints.length === 0 ? ' dis' : ''}`} disabled={selectedPoints.length === 0} aria-describedby={selectedPoints.length === 0 ? `${ids}-why` : undefined} onClick={() => setOverlay(null)}>{t('card.done')}</button>
          {selectedPoints.length === 0 && <p className="c" id={`${ids}-why`} style={{ textAlign: 'center' }}>{t('card.pointChoose')}</p>}
        </Sheet>
      )}

      {overlay === 'discard' && (
        <Sheet title={t('card.discardTitle')} onClose={() => setOverlay(null)} role="alertdialog" closeButton={false} describedBy={`${ids}-discard`}>
          <p className="t c2" id={`${ids}-discard`}>{t('card.discardText')}</p>
          <button type="button" className="btn btn-p lg w" onClick={() => setOverlay(null)} data-autofocus>{t('card.keep')}</button>
          {isCreate && <button type="button" className="btn btn-o w" onClick={() => void saveDraft()}>{t('card.saveDraft')}</button>}
          <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={onClose}>{t('card.leaveWithoutSaving')}</button>
        </Sheet>
      )}

      {overlay === 'deleteDraft' && (
        <Sheet title={t('card.deleteDraftTitle')} onClose={() => setOverlay(null)} role="alertdialog" closeButton={false} describedBy={`${ids}-delete`}>
          <p className="t c2" id={`${ids}-delete`}>{t('card.deleteDraftText')}</p>
          <button type="button" className="btn btn-p lg w" onClick={() => setOverlay(null)} data-autofocus>{t('card.keep')}</button>
          <button type="button" className="btn btn-do w" onClick={() => void deleteDraft()}>{t('card.delete')}</button>
        </Sheet>
      )}
    </Phone>
  );
}
