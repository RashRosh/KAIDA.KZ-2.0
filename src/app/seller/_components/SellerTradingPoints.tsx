'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '@/modules/offers/drafts/offer-draft.contract';
import { pointProducts } from '@/modules/offers/point-products';
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { LocationGeo, LocationType, LocationView } from '@/modules/locations/contracts/location.contract';
import { geoDraft, pinAt, confirmAddress, selectAddress, changeAddress, clearPin, type AddressMatch } from './point-form-state';
import { inspectManualLocationInput } from '@/modules/locations/contracts/manual-location-input';
import type { SellerView } from '@/modules/sellers/contracts/seller.contract';
import type { PointDetailsView } from '@/modules/locations/details/point-details.contract';
import { hasAnyKnownDay, openingHoursSchema, unsetOpeningHours, WEEKDAYS, type OpeningHours } from '@/modules/locations/hours/opening-hours';
import { formatInterval, groupSchedule } from '@/modules/locations/hours/opening-hours-view';
import { OpeningHoursFields, PointContactStatus, PointContactsFields } from './PointDetailsFields';
import { canonicalPhone, formatPhone, holdsLoginNumber, type ContactsDraft } from './contact-chips';
import { Bar, DesktopSplit, Ic, Nav, Phone, shakeErrors, Sheet, Toast, TOAST_MS } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import type { MessageKey } from '@/i18n/keys';
import { AddressSuggestionInput } from './AddressSuggestionInput';
import { MarketLocationFields, useMarketDirectory } from './MarketLocationFields';
import { emptyMarketDraft, marketDraftOf, marketPartsOf, marketPayload, type MarketDraft } from './market-draft';
import { isMarketLocationType } from '@/modules/locations/market/market-location';
import { formatMarketLocation } from '@/modules/locations/market/format-market-location';
import { availableSellerInputMethods, type SellerInputMethod } from './input-hub';
import { derivedSellerName } from './offer-editor-state';

type ApiError = { error?: { code?: string; message?: string } };
type LocationResponse = { location?: LocationView; details?: PointDetailsView } & ApiError;
type SellerResponse = { seller?: SellerView } & ApiError;

const typeLabelKeys: Record<LocationType, MessageKey> = {
  market: 'points.type.market', shop: 'points.type.shop', pavilion: 'points.type.pavilion', home: 'points.type.home', other: 'points.type.other',
};

// How saved contacts appear in the form: formatted numbers and the point's Telegram switch; a new point copies neither
// (seller-tg-contact D-2 = A: a new point never shows Telegram by itself).
function contactsOf(source: PointDetailsView | undefined, copy = false): ContactsDraft {
  const phone = copy ? undefined : source?.contacts.phone?.e164;
  const whatsapp = copy ? undefined : source?.contacts.whatsapp?.e164;
  const telegramLinked = copy ? false : source?.contacts.telegramLinked ?? false;
  return { phone: phone ? formatPhone(phone) : '', whatsapp: whatsapp ? formatPhone(whatsapp) : '', telegramLinked };
}

function snapshot(
  sellerName: string, name: string, type: LocationType, address: ReturnType<typeof geoDraft>,
  market: MarketDraft, contacts: ContactsDraft, hours: OpeningHours,
) {
  const { addressText, addressDirectoryEntryId, draftGeo } = address;
  return JSON.stringify({
    sellerName: sellerName.trim(), name: name.trim(), type, addressText: addressText.trim(), addressDirectoryEntryId,
    latitude: draftGeo?.latitude, longitude: draftGeo?.longitude, market: marketPayload(type, market), contacts, hours,
  });
}

function initialSnapshot(point?: LocationView, source?: PointDetailsView) {
  return snapshot('', point?.name ?? '', point?.type ?? 'shop', geoDraft(point?.addressText, point?.geo),
    marketDraftOf(point?.market), contactsOf(source, !point), source?.openingHours ?? unsetOpeningHours());
}

function browserGeoErrorKey(error: GeolocationPositionError): MessageKey {
  if (error.code === 1) return 'points.geoDenied';
  if (error.code === 2) return 'points.geoUnavailable';
  if (error.code === 3) return 'points.geoTimeout';
  return 'points.geoGeneric';
}

type Props = {
  seller: SellerView | null;
  onSellerChange: (seller: SellerView) => void;
  autoOpenAdd?: boolean;
  // A caller that continues elsewhere after a new point (the text list it came from) gets the point; without one the
  // screen offers «Добавить товары в эту точку» itself (seller-ai-text-real-parser §16).
  onLocationCreated?: (location: LocationView) => void;
  textInputEnabled?: boolean;
  voiceInputEnabled?: boolean;
  photoInputEnabled?: boolean;
  // seller-card-point-link: the editor of one existing point opens at once (from a card) and hands back to the caller.
  editLocationId?: string;
  onClose?: (result: 'saved' | 'cancelled') => void;
};

export function SellerTradingPoints({ seller, onSellerChange, autoOpenAdd = false, onLocationCreated, textInputEnabled = false, voiceInputEnabled = false, photoInputEnabled = false, editLocationId, onClose }: Props) {
  const { t, locale } = useSellerI18n();
  const router = useRouter();
  // The point products are about to be added to, and whether it was created just now.
  // A point created just now gets an inline «Добавить товары в эту точку» panel (nothing is covered); the choice of
  // manual entry or a text list opens as a sheet only when asked for.
  const [createdPoint, setCreatedPoint] = useState<LocationView | null>(null);
  const [addTarget, setAddTarget] = useState<LocationView | null>(null);
  const inputMethods = availableSellerInputMethods(textInputEnabled, { voiceInputEnabled, photoInputEnabled });
  const canChooseMethod = inputMethods.length > 1;
  const ids = useId();
  const locations = seller?.locations ?? [];
  const embeddedLocation = editLocationId ? locations.find((location) => location.id === editLocationId) : undefined;
  const embedded = Boolean(editLocationId);
  const [mode, setMode] = useState<'closed' | 'add' | 'edit'>(() => embeddedLocation ? 'edit' : autoOpenAdd && locations.length === 0 ? 'add' : 'closed');
  const [editingId, setEditingId] = useState<string | null>(embeddedLocation?.id ?? null);
  const [sellerDisplayName, setSellerDisplayName] = useState('');
  const [name, setName] = useState(embeddedLocation?.name ?? '');
  const [type, setType] = useState<LocationType>(embeddedLocation?.type ?? 'shop');
  const [address, setAddress] = useState(() => geoDraft(embeddedLocation?.addressText, embeddedLocation?.geo));
  const { addressText, addressDirectoryEntryId, draftGeo, draftGeoDirty } = address;
  // B-MARKET-TEXT: the optional place inside a market (market and pavilion points, D-2 = A)
  const [market, setMarket] = useState<MarketDraft>(() => marketDraftOf(embeddedLocation?.market));
  // the directory is read for the form and, for the list, only when a point names a directory market
  const marketDirectory = useMarketDirectory(mode !== 'closed' || locations.some((location) => Boolean(location.market?.marketId)));
  const [submitting, setSubmitting] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [manualGeoOpen, setManualGeoOpen] = useState(false);
  const [nearby, setNearby] = useState<NearbyResult | 'loading' | null>(null);
  const lookup = useRef<AbortController | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [details, setDetails] = useState<Map<string, PointDetailsView>>(new Map());
  const [detailsLoadStatus, setDetailsLoadStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const detailsLoaded = detailsLoadStatus === 'loaded';
  const [contacts, setContacts] = useState<ContactsDraft>(() => contactsOf(undefined));
  const [hours, setHours] = useState<OpeningHours>(unsetOpeningHours);
  const [hoursNeedsReview, setHoursNeedsReview] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [baseline, setBaseline] = useState(() => initialSnapshot(embeddedLocation));
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [clientRequestId, setClientRequestId] = useState(() => mode === 'add' ? crypto.randomUUID() : null);
  const editing = locations.find((location) => location.id === editingId);
  const formReady = mode === 'add' || Boolean(editing && detailsLoaded && details.has(editing.id));
  const detailRequest = useRef<AbortController | null>(null);
  // contact-default: the owner's login number for the chips; stays null (no chip, no error) when it cannot be read.
  const [loginPhone, setLoginPhone] = useState<string | null>(null);
  const loginPhoneRequested = useRef(false);
  useEffect(() => {
    if (mode === 'closed' || loginPhoneRequested.current) return;
    loginPhoneRequested.current = true;
    void (async () => {
      try {
        const response = await fetch('/api/auth/me', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { user: { phone?: string } | null };
        if (data.user?.phone) setLoginPhone(data.user.phone);
      } catch {
        // The chips are a convenience: without the number there is no chip and no message.
      }
    })();
  }, [mode]);

  const loadDetails = useCallback(async (target?: LocationView, refreshOnly = false) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    if (!refreshOnly) setDetailsLoadStatus('loading');
    try {
      const response = await fetch('/api/seller/points/details', {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error();
      const data = await response.json() as { points: PointDetailsView[] };
      if (controller.signal.aborted) return null;
      const loaded = new Map(data.points.filter((point) => point.contacts && point.openingHours)
        .map((point) => [point.locationId, point]));
      if (refreshOnly) {
        setDetails((current) => new Map([...current, ...loaded]));
        return loaded;
      }
      if (target) {
        const source = loaded.get(target.id);
        if (!source) throw new Error();
        fillDetails(source);
        setBaseline(initialSnapshot(target, source));
      }
      setDetails(loaded);
      setDetailsLoadStatus('loaded');
      return loaded;
    } catch {
      if (controller.signal.aborted) return null;
      if (!refreshOnly) setDetailsLoadStatus('error');
    }
  }, []);

  useEffect(() => () => {
    detailRequest.current?.abort();
    lookup.current?.abort();
  }, []);

  // seller-ai-text-real-parser §21: «Товары точки · N» — N counted by the same rule as the point's own list.
  const [cardCounts, setCardCounts] = useState<Map<string, number>>(new Map());
  const [countsLoaded, setCountsLoaded] = useState(false);
  const [countsError, setCountsError] = useState(false);
  const loadCardCounts = useCallback(async (signal: AbortSignal) => {
    setCountsError(false);
    try {
      const [offersResponse, draftsResponse] = await Promise.all([
        fetch('/api/seller/offers', { cache: 'no-store', signal }),
        fetch('/api/seller/drafts', { cache: 'no-store', signal }),
      ]);
      if (!offersResponse.ok || !draftsResponse.ok) throw new Error();
      const { offers } = await offersResponse.json() as { offers: SellerOfferView[] };
      const { drafts } = await draftsResponse.json() as { drafts: OfferDraftView[] };
      if (signal.aborted) return;
      setCountsLoaded(true);
      setCardCounts(new Map((seller?.locations ?? []).map((location) => [location.id, pointProducts(offers, drafts, location.id).total])));
    } catch {
      if (!signal.aborted) setCountsError(true);
    }
  }, [seller]);
  useEffect(() => {
    if (!seller || embedded || mode !== 'closed') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void loadDetails(); void loadCardCounts(controller.signal); }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [seller, embedded, mode, loadDetails, loadCardCounts]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(''), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  function fillDetails(source?: PointDetailsView, copy = false) {
    setContacts(contactsOf(source, copy));
    setHours(source?.openingHours ?? unsetOpeningHours());
    setHoursNeedsReview(source?.openingHoursNeedsReview ?? false);
  }

  async function beginAdd() {
    const latest = locations.at(-1);
    const available = latest && !detailsLoaded ? await loadDetails() : details;
    if (available === null) return;
    const source = latest && available?.get(latest.id);
    const sourceHasHours = Boolean(source?.openingHours && hasAnyKnownDay(source.openingHours));
    fillDetails(source, true);
    setBaseline(initialSnapshot(undefined, source));
    setCopiedFrom(latest && sourceHasHours ? latest.name : null);
    setClientRequestId(crypto.randomUUID());
    setStatus('');
    setMode('add');
  }

  function beginEdit(location: LocationView) {
    setName(location.name);
    setType(location.type);
    setAddress(geoDraft(location.addressText, location.geo));
    setMarket(marketDraftOf(location.market));
    setEditingId(location.id);
    setStatus('');
    setMode('edit');
    void loadDetails(location);
  }

  const skipHistoryPopRef = useRef(false);

  function closeForm(result: 'saved' | 'cancelled' = 'cancelled') {
    if ((result === 'saved' && onLocationCreated) || (result === 'cancelled' && onClose && !embedded)) {
      skipHistoryPopRef.current = true;
      if (typeof window !== 'undefined' && window.history.state?.pointDraft === ids) {
        window.history.replaceState({ ...window.history.state, pointDraft: undefined }, '');
      }
    }
    detailRequest.current?.abort();
    cancelLookup();
    setManualGeoOpen(false);
    setConfirmDiscard(false);
    setSellerDisplayName('');
    setName('');
    setType('shop');
    setAddress(geoDraft());
    setMarket(emptyMarketDraft());
    setEditingId(null);
    setCopiedFrom(null);
    setClientRequestId(null);
    setError('');
    setMode('closed');
    onClose?.(result);
  }

  const dirty = mode !== 'closed' && formReady && snapshot(
    sellerDisplayName, name, type, address, market, contacts, hours,
  ) !== baseline;
  function goBack() {
    if (submitting) return;
    if (manualGeoOpen) setManualGeoOpen(false);
    else if (confirmDiscard) setConfirmDiscard(false);
    else if (dirty) setConfirmDiscard(true);
    else closeForm();
  }
  const goBackRef = useRef(goBack);
  useEffect(() => { goBackRef.current = goBack; });

  useEffect(() => {
    if (mode === 'closed') return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      goBackRef.current();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode]);

  useEffect(() => {
    if (!dirty) return;
    skipHistoryPopRef.current = false;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    // One same-URL entry lets device Back reach the editor before the router leaves the page.
    const armBack = () => window.history.pushState({ ...window.history.state, pointDraft: ids }, '');
    function onBack() {
      armBack();
      goBackRef.current();
    }
    armBack();
    window.addEventListener('popstate', onBack);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('beforeunload', warn);
      if (!skipHistoryPopRef.current && window.history.state?.pointDraft === ids) window.history.back();
    };
  }, [dirty, ids]);

  useEffect(() => {
    if (!embeddedLocation) return;
    const timer = window.setTimeout(() => void loadDetails(embeddedLocation), 0);
    return () => window.clearTimeout(timer);
    // Read once on opening the card, so a parent refresh never resets the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (error) document.getElementById(`${ids}-error`)?.scrollIntoView({ block: 'nearest' });
  }, [error, ids]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formReady || submitting || geoBusy) return;
    shakeErrors();
    setError('');
    setStatus('');
    const normalizedName = name.trim();
    const normalizedAddress = addressText.trim();
    if (!normalizedName) {
      setError(t('points.nameRequired'));
      return;
    }
    if (!normalizedAddress) {
      setError(t('points.addressRequired'));
      return;
    }
    if (!openingHoursSchema.safeParse(hours).success) {
      setError(t('pointDetails.hoursInvalid'));
      return;
    }
    // seller-tg-contact: the switch is sent only when it changed, so saving a point never clears an older stored value.
    const savedTelegramLinked = mode === 'edit' && editingId ? details.get(editingId)?.contacts.telegramLinked ?? false : false;
    const telegram = contacts.telegramLinked !== savedTelegramLinked ? { telegramLinked: contacts.telegramLinked } : {};

    const location = {
      name: normalizedName, type, addressText: normalizedAddress, ...marketPayload(type, market),
      ...(addressDirectoryEntryId ? { addressDirectoryEntryId } : {}),
      ...(draftGeoDirty || (mode === 'add' && draftGeo) ? { geo: draftGeo } : {}),
      details: { phone: contacts.phone.trim() || null, whatsapp: contacts.whatsapp.trim() || null, ...telegram, openingHours: hours },
    };
    const request = clientRequestId ? { clientRequestId } : {};
    setSubmitting(true);
    try {
      const firstSetup = !seller;
      const response = await fetch(firstSetup ? '/api/seller/setup' : mode === 'edit' ? `/api/seller/locations/${editingId}` : '/api/seller/locations', {
        method: mode === 'edit' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify(firstSetup
          ? { seller: { displayName: sellerDisplayName.trim() || normalizedName }, location, ...request }
          : { ...location, ...request }),
      });
      const data = await response.json() as LocationResponse & SellerResponse;
      const savedSeller = firstSetup ? data.seller : null;
      const savedLocation = data.location ?? savedSeller?.locations[0];
      if (!response.ok || !savedLocation || (firstSetup && !savedSeller)) {
        const code = data.error?.code;
        setError(code === 'PILOT_SELLER_INVITE_ONLY' ? t('pilotSeller.inviteOnlyError')
          : code === 'INVALID_PHONE' ? t('error.INVALID_PHONE')
          : code === 'TELEGRAM_NOT_LINKED' ? t('pointDetails.telegramRelink') : t('points.saveError'));
        return;
      }

      const nextSeller = savedSeller ?? {
        ...seller!,
        locations: mode === 'edit'
          ? locations.map((location) => location.id === savedLocation.id ? savedLocation : location)
          : [...locations, savedLocation],
      };
      const savedDetails = data.details;
      if (savedDetails) setDetails((current) => new Map(current).set(savedLocation.id, savedDetails));
      onSellerChange(nextSeller);
      setStatus(mode === 'edit' ? t('points.saved') : t('points.added'));
      const created = mode === 'add';
      closeForm('saved');
      if (created && onLocationCreated) onLocationCreated(savedLocation);
      else if (created && !embedded) setCreatedPoint(savedLocation);
    } catch {
      setError(t('points.saveError'));
    } finally {
      setSubmitting(false);
    }
  }

  function cancelLookup() {
    lookup.current?.abort();
    setGeoBusy(false);
    setNearby(null);
  }

  function placePin(pin: LocationGeo, controller: AbortController, result?: Promise<NearbyResult>) {
    cancelLookup();
    lookup.current = controller;
    setAddress((current) => pinAt(current, pin));
    setError('');
    setNearby('loading');
    void (result ?? nearestAddress(pin, controller.signal)).then((match) => {
      if (!controller.signal.aborted) setNearby(match);
    });
  }

  function requestGeo() {
    setError('');
    if (!navigator.geolocation) {
      setError(t('points.unsupported'));
      return;
    }
    cancelLookup();
    const controller = new AbortController();
    lookup.current = controller;
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!controller.signal.aborted) placePin(coords, new AbortController());
      },
      (geoError) => {
        if (controller.signal.aborted) return;
        setGeoBusy(false);
        setError(t(browserGeoErrorKey(geoError)));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function chooseNearby(entry: AddressMatch | null) {
    setAddress(confirmAddress(address, entry));
    setNearby(null);
  }

  function openManualInput(locationId: string) {
    router.push(`/seller?new=1&at=${locationId}&back=${encodeURIComponent('/seller/points')}`);
  }

  function addProducts(location: LocationView) {
    if (canChooseMethod) setAddTarget(location);
    else openManualInput(location.id);
  }

  const statusToast = status && <Toast>{status}</Toast>;
  const addProductsSheet = addTarget && (
    <AddProductsSheet
      location={addTarget}
      methods={inputMethods}
      onSelect={(method) => {
        setAddTarget(null);
        if (method === 'manual') openManualInput(addTarget.id);
        else if (method === 'voice') router.push(`/seller/voice-input?point=${addTarget.id}&back=${encodeURIComponent('/seller/points')}`);
        else if (method === 'photo') router.push(`/seller/photo-input?point=${addTarget.id}&back=${encodeURIComponent('/seller/points')}`);
        else router.push(`/seller/text-input?point=${addTarget.id}`);
      }}
      onClose={() => setAddTarget(null)}
    />
  );
  const errorBanner = error && (
    <div id={`${ids}-error`} className={`banner err ${frame.notice} ${frame.noticeErr} ${frame.pointNoticeBanner}`} role="alert">
      <SellerIcon name="alert" size={20} /><p className="c" style={{ color: 'var(--ink)', flex: 1 }}>{error}</p>
    </div>
  );

  // AI-S12A · Point: one screen for a new or an existing point — name, place, contacts, opening hours.
  if (mode !== 'closed') {
    const saved = editing ? details.get(editing.id)?.contacts : undefined;
    const nameInvalid = error === t('points.nameRequired');
    const addressInvalid = error === t('points.addressRequired');
    const marketPayloadFields = isMarketLocationType(type) ? marketPayload(type, market) : null;
    const marketPreview = marketPayloadFields && 'marketId' in marketPayloadFields
      ? formatMarketLocation(marketPartsOf({
        marketId: marketPayloadFields.marketId ?? null,
        customName: marketPayloadFields.customMarketName ?? null,
        pavilion: marketPayloadFields.marketPavilion ?? null,
        row: marketPayloadFields.marketRow ?? null,
        stall: marketPayloadFields.marketStall ?? null,
        landmark: marketPayloadFields.marketLandmark ?? null,
      }, marketDirectory.markets), locale)
      : null;
    const explicitPhone = contacts.phone.trim();
    const explicitWhatsapp = contacts.whatsapp.trim();
    const explicitTelegram = Boolean(seller) && contacts.telegramLinked;
    const phoneCanonical = canonicalPhone(explicitPhone);
    const whatsappCanonical = canonicalPhone(explicitWhatsapp);
    const phonePublicReady = Boolean(explicitPhone) && (
      holdsLoginNumber(explicitPhone, loginPhone)
      || Boolean(saved?.phone?.verified && saved.phone.e164 === phoneCanonical)
    );
    const whatsappPublicReady = Boolean(explicitWhatsapp) && (
      holdsLoginNumber(explicitWhatsapp, loginPhone)
      || Boolean(saved?.whatsapp?.verified && saved.whatsapp.e164 === whatsappCanonical)
    );
    const hasExplicitContacts = Boolean(explicitPhone || explicitWhatsapp || explicitTelegram);
    const hasKnownHours = hasAnyKnownDay(hours);
    const hoursGroups = hasKnownHours ? groupSchedule(hours) : [];
    const dayLabel = (index: number) => t(`hours.day.${WEEKDAYS[index]!}` as MessageKey);
    const livePointSummary = (
      <section className={frame.livePreviewCard} aria-label={t('preview.action')} data-testid="point-live-summary">
        <div className={frame.livePreviewHead}>
          <span className={frame.livePreviewHeadLabel}>
            <SellerIcon name="eye" size={18} />
            <span>{t('preview.action')}</span>
          </span>
        </div>
        <span className={frame.livePreviewBadge}>
          {t(typeLabelKeys[type])}
        </span>
        <div className={frame.livePreviewBody}>
          <h2 className={frame.livePreviewTitle}>{name.trim() || t('showcase.draftUntitled')}</h2>
          <p className={frame.cap}>{addressText.trim() || t('points.addressPlaceholder')}</p>
          {marketPreview?.summaryLine && <p className={frame.cap}>{marketPreview.summaryLine}</p>}
          {marketPreview?.landmarkLine && <p className={frame.cap}>{marketPreview.landmarkLine}</p>}
        </div>
        <div className={frame.livePreviewSection}>
          <div className={frame.livePreviewLine}>
            <SellerIcon name="route" size={16} />
            <span className={frame.livePreviewLineBody}>
              {draftGeo ? (draftGeoDirty ? t('points.geoDraft') : t('points.geoSet')) : t('points.geoNotSet')}
            </span>
          </div>
        </div>
        <div className={frame.livePreviewSection}>
          <span className={frame.sourceSectionLabel}>{t('pointDetails.contacts')}</span>
          {hasExplicitContacts ? (
            <>
              {explicitPhone && (
                <div className={frame.livePreviewLine} data-testid="point-summary-phone">
                  <div className={frame.livePreviewLineBody}>
                    <span>{t('pointDetails.phone')}: <b className="num">{explicitPhone}</b></span>
                    <span className={frame.cap}>
                      {phonePublicReady ? t('pointDetails.consequencePhone') : t('pointDetails.consequencePhonePending')}
                    </span>
                  </div>
                </div>
              )}
              {explicitWhatsapp && (
                <div className={frame.livePreviewLine} data-testid="point-summary-whatsapp">
                  <div className={frame.livePreviewLineBody}>
                    <span>WhatsApp: <b className="num">{explicitWhatsapp}</b></span>
                    <span className={frame.cap}>
                      {whatsappPublicReady ? t('pointDetails.consequenceWhatsapp') : t('pointDetails.consequenceWhatsappPending')}
                    </span>
                  </div>
                </div>
              )}
              {explicitTelegram && (
                <div className={frame.livePreviewLine} data-testid="point-summary-telegram">
                  <SellerIcon name="telegram" size={16} />
                  <span className={frame.livePreviewLineBody}>{t('pointDetails.telegramShowPoint')}</span>
                </div>
              )}
            </>
          ) : (
            <p className={frame.cap} data-testid="point-summary-no-contacts">{t('pointDetails.none')}</p>
          )}
        </div>
        <div className={frame.livePreviewSection}>
          <span className={frame.sourceSectionLabel}>{t('hours.label')}</span>
          {hasKnownHours ? (
            <ul className={frame.livePreviewHours}>
              {hoursGroups.map((group) => {
                const daysText = group.from === group.to ? dayLabel(group.from) : `${dayLabel(group.from)}–${dayLabel(group.to)}`;
                const valText = group.schedule.kind === 'intervals'
                  ? group.schedule.intervals.map(formatInterval).join(', ')
                  : group.schedule.kind === '24h'
                    ? t('hours.aroundTheClock')
                    : group.schedule.kind === 'closed'
                      ? t('hours.dayOff')
                      : t('hours.notSpecified');
                return (
                  <li key={`${group.from}-${group.to}`}>
                    <span>{daysText}</span>
                    <span>{valText}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={frame.cap}>{t('hours.notSet')}</p>
          )}
        </div>
      </section>
    );
    return (
      <Phone layout="split">
        <Bar title={editing?.name ?? t('points.new')} onBack={goBack} backDisabled={submitting} backLabel={embedded ? t('points.backToCard') : t('editor.back')} />
        <form id={`${ids}-form`} className={`body ${frame.formBody}`} onSubmit={submit} noValidate aria-label={mode === 'edit' ? t('points.edit') : t('points.new')}>
          <DesktopSplit
            sideLabel={t('preview.action')}
            sideClassName={frame.desktopOnlySide}
            desktopOnlySide
            side={formReady ? livePointSummary : undefined}
            main={(
              <>
          {errorBanner}
          {embedded && <p className="c c2">{t('points.sharedHint')}</p>}
          {!formReady && (detailsLoadStatus === 'error' || detailsLoaded ? (
            <div className={`banner err ${frame.geoChoice}`} role="alert">
              <p>{t('points.detailsError')}</p>
              <button type="button" className="btn btn-o w" data-testid="point-details-retry"
                onClick={() => void loadDetails(editing)}>{t('editor.retry')}</button>
            </div>
          ) : <p role="status">{t('seller.loading')}</p>)}
          {formReady && (
            <>
              {!seller && (() => {
                const previewName = derivedSellerName(sellerDisplayName, name);
                const sellerNameDescribedBy = [`${ids}-seller-name-hint`, previewName ? `${ids}-seller-name-preview` : null].filter(Boolean).join(' ');
                return (
                  <div className="fld">
                    <label htmlFor="seller-display-name">{t('points.sellerName')} <span className="req">· {t('editor.optional')}</span></label>
                    <input id="seller-display-name" className="inp" value={sellerDisplayName} onChange={(event) => setSellerDisplayName(event.target.value)} maxLength={120} disabled={submitting} autoComplete="name" aria-describedby={sellerNameDescribedBy} />
                    <span className="hint" id={`${ids}-seller-name-hint`}>{t('points.sellerNameHelp')}</span>
                    {previewName && (
                      <span className="hint" id={`${ids}-seller-name-preview`} aria-live="polite">{t('point.sellerNamePreview', { name: previewName })}</span>
                    )}
                  </div>
                );
              })()}
              <div className="fld">
                <label htmlFor="trading-location-type">{t('points.type')}</label>
                <select id="trading-location-type" className="inp" value={type} onChange={(event) => setType(event.target.value as LocationType)} disabled={submitting} required>
                  <option value="market">{t('points.type.market')}</option>
                  <option value="shop">{t('points.type.shop')}</option>
                  <option value="pavilion">{t('points.type.pavilion')}</option>
                  <option value="home">{t('points.type.home')}</option>
                  <option value="other">{t('points.type.other')}</option>
                </select>
              </div>
              <div className="fld">
                <label htmlFor="trading-location-name">{t('points.name')}</label>
                <input id="trading-location-name" className="inp" placeholder={t(`points.example.${type}`)}
                  aria-invalid={nameInvalid} aria-describedby={`${ids}-name-hint${nameInvalid ? ` ${ids}-error` : ''}`}
                  value={name} onChange={(event) => setName(event.target.value)} maxLength={120} disabled={submitting} required />
                <span className="hint" id={`${ids}-name-hint`}>{t('points.nameHint')}</span>
              </div>
              <div className="fld">
                <AddressSuggestionInput
                  id="trading-location-address"
                  label={t('points.address')}
                  invalid={addressInvalid}
                  describedBy={addressInvalid ? `${ids}-error` : undefined}
                  value={addressText}
                  onChange={(value) => setAddress(changeAddress(address, value))}
                  selectedEntryId={addressDirectoryEntryId}
                  onSelectAddress={(suggestion) => {
                    cancelLookup();
                    setAddress(selectAddress({ ...suggestion, entryId: suggestion.id }));
                  }}
                  placeholder={t('points.addressPlaceholder')}
                  hint={draftGeo ? undefined : t('points.addressPinHint')}
                  disabled={submitting}
                  required
                  autoComplete="street-address"
                />
                <div className={`card ${frame.detailActions}`} style={{ marginTop: 6 }}>
                  <button type="button" className={`li ${frame.detailActionRow}`} disabled={geoBusy || submitting} onClick={requestGeo}>
                    <div className={frame.pointPin} aria-hidden="true">{geoBusy ? <span className="spin" /> : <SellerIcon name="aim" size={20} />}</div>
                    <div className={frame.sourceBody}>
                      <div className={`ts ${frame.sourceTitle}`}>{geoBusy ? t('points.locating') : t('points.geoUseMine')}</div>
                      <p className={frame.sourceHint}>{t('points.geoOnce')}</p>
                    </div>
                    <SellerIcon name="right" />
                  </button>
                  <button type="button" className={`li ${frame.detailActionRow}`} disabled={geoBusy || submitting} onClick={() => setManualGeoOpen(true)}>
                    <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="link" size={20} /></div>
                    <div className={frame.sourceBody}>
                      <div className={`ts ${frame.sourceTitle}`}>{t('points.mapAction')}</div>
                    </div>
                    <SellerIcon name="right" />
                  </button>
                </div>
                {draftGeo && (
                  <div className={frame.geoChoice} aria-live="polite">
                    {!addressDirectoryEntryId && <p className="ts">{draftGeoDirty ? t('points.geoDraft') : t('points.geoSet')}</p>}
                    <MapCheck pin={draftGeo} />
                    {nearby === 'loading' && <p className="c c2">{t('points.searchAddress')}</p>}
                    {(nearby === 'none' || nearby === 'error') && (
                      <p className="c c2">{nearby === 'none' ? t('points.noAddress') : t('points.lookupError')}</p>
                    )}
                    {nearby && typeof nearby === 'object' && (
                      <div className={`card ${frame.confirmCard}`} data-testid="point-nearby">
                        <p className={frame.cap}>{t('points.nearby')}</p>
                        <p className="ts">{nearby.addressText}</p>
                        <a className={frame.addrOsmLink} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors · ODbL</a>
                        <button type="button" className="btn btn-o w" disabled={submitting} onClick={() => chooseNearby(nearby)}>{t('points.useAddress')}</button>
                        <button type="button" className="btn btn-g w" disabled={submitting} onClick={() => chooseNearby(null)}>{t('points.keepAddress')}</button>
                      </div>
                    )}
                    {address.mismatch && (
                      <div className={`banner warn ${frame.geoChoice}`} role="alert">
                        <p>{t('points.mismatch')}</p>
                        <button type="button" className="btn btn-o w" disabled={geoBusy || submitting} onClick={requestGeo}>{t('points.geoUpdatePin')}</button>
                        <button type="button" className="btn btn-g w" disabled={submitting} onClick={() => {
                          cancelLookup();
                          setAddress(clearPin(address));
                        }}>{t('points.clearPin')}</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {isMarketLocationType(type) && (
                <MarketLocationFields idPrefix={ids} value={market} onChange={setMarket} markets={marketDirectory.markets} failed={marketDirectory.failed} disabled={submitting}
                  onMarketChosen={(chosen) => {
                    // only an empty address is filled with the market's address hint; it stays editable (no coordinates)
                    if (addressText.trim() === '') {
                      setAddress(changeAddress(address, chosen.addressText));
                    }
                  }} />
              )}
              <PointContactsFields value={contacts} onChange={setContacts} disabled={submitting} saved={saved} loginPhone={loginPhone} telegram={Boolean(seller)} />
              {editing && (['phone', 'whatsapp'] as const).map((channel) => {
                const contact = details.get(editing.id)?.contacts[channel];
                return contact && !contact.verified ? (
                  <PointContactStatus key={channel} label={channel === 'phone' ? t('pointDetails.phone') : 'WhatsApp'} contact={contact}
                    onVerified={() => { setStatus(t('pointDetails.verifiedStatus')); void loadDetails(undefined, true); }} />
                ) : null;
              })}
              <OpeningHoursFields value={hours} onChange={setHours} disabled={submitting} needsReview={hoursNeedsReview} sourceName={copiedFrom} />
            </>
          )}
              </>
            )}
          />
        </form>
        <div className="foot">
          <button type="submit" form={`${ids}-form`} className="btn btn-p lg w" disabled={submitting || !formReady || geoBusy} aria-busy={submitting}>
            {submitting && <span className="spin" />}{submitting ? t('points.saving') : t('points.save')}
          </button>
        </div>
        {status && <Toast bottom={96}>{status}</Toast>}
        {confirmDiscard && (
          <Sheet title={t('card.discardTitle')} onClose={() => setConfirmDiscard(false)} role="alertdialog" closeButton={false} describedBy={`${ids}-discard`}>
            <p className="t c2" id={`${ids}-discard`}>{embedded ? t('points.discardText') : t('points.discardStandalone')}</p>
            <button type="button" className="btn btn-p lg w" onClick={() => setConfirmDiscard(false)} data-autofocus>{t('card.keep')}</button>
            <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={() => closeForm()}>{t('card.leaveWithoutSaving')}</button>
          </Sheet>
        )}
        {manualGeoOpen && <ManualGeoSheet pin={draftGeo} onClose={() => setManualGeoOpen(false)} onConfirm={placePin} />}
      </Phone>
    );
  }

  // Embedded in a card, a closed form means «back to the card»: the list of points is not shown.
  if (embedded) return null;

  // AI-S12 / E2 S17 · Points: empty state or the list of points with their contacts.
  return (
    <Phone>
      <Bar title={t('points.title')} />
      {locations.length === 0 ? (
        <main className={`body ${frame.list}`} style={{ gap: 24 }}>
          <div className={frame.empty}>
            <svg viewBox="0 0 240 180" aria-hidden="true" focusable="false">
              <path d="M120 148s-42-36-42-70a42 42 0 0 1 84 0c0 34-42 70-42 70z" fill="#e29dff" />
              <circle cx="120" cy="78" r="18" fill="#fdfbff" />
              <rect x="64" y="150" width="112" height="10" rx="5" fill="#d8c3e4" />
            </svg>
            <h2>{t('points.emptyTitle')}</h2>
            <p>{t('points.empty')}</p>
          </div>
          {errorBanner}
          <button type="button" className="btn btn-p lg w" onClick={beginAdd}>
            <SellerIcon name="plus" size={20} />{t('points.add')}
          </button>
        </main>
      ) : (
        <main className={`body ${frame.list}`}>
          {errorBanner}
          {createdPoint && locations.some((location) => location.id === createdPoint.id) && (
            <div className={frame.pointCreated} role="status" data-testid="point-created-panel">
              <div className={frame.pointCreatedTitle}>{t('points.createdTitle', { name: createdPoint.name })}</div>
              <p className={frame.pointCreatedText}>{t('points.addProductsHint', { name: createdPoint.name })}</p>
              <button type="button" className="btn btn-p lg w" onClick={() => addProducts(createdPoint)}
                aria-haspopup={canChooseMethod ? 'dialog' : undefined} data-testid="point-created-add">
                <SellerIcon name="plus" size={20} />{t('points.addProducts')}
              </button>
              <button type="button" className="btn btn-g w" onClick={() => setCreatedPoint(null)}>{t('points.addLater')}</button>
            </div>
          )}
          {locations.map((location) => {
            const point = details.get(location.id);
            const channels = (['phone', 'whatsapp'] as const).filter((channel) => point?.contacts[channel]);
            const waiting = channels.some((channel) => point?.contacts[channel]?.verified === false);
            return (
              <article key={location.id} className={frame.pointCard}>
                <button type="button" className={frame.pointRow} onClick={() => beginEdit(location)}
                  aria-label={t('points.editNamed', { name: location.name })} data-testid={`trading-point-${location.id}`}>
                  <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="pin" size={20} /></div>
                  <div className={frame.pointInfo}>
                    <div className={frame.pointName}>{location.name}</div>
                    <p className={frame.cap}>{t(typeLabelKeys[location.type])} · {location.addressText}</p>
                    {(() => {
                      const place = formatMarketLocation(marketPartsOf(location.market, marketDirectory.markets), locale);
                      return place && (
                        <>
                          {place.summaryLine && <p className={frame.cap} data-testid={`point-market-line-${location.id}`}>{place.summaryLine}</p>}
                          {place.landmarkLine && <p className={frame.cap} data-testid={`point-landmark-line-${location.id}`}>{place.landmarkLine}</p>}
                        </>
                      );
                    })()}
                    {channels.length > 0 ? (
                      <div className={frame.pointMeta}>
                        {channels.includes('phone') && <Ic name="phone" className="xs c2" />}
                        {/* eslint-disable-next-line @next/next/no-img-element -- mockup brand mark */}
                        {channels.includes('whatsapp') && <img src="/kaida/icons/127a626f246aa48c4b8bc196e32e93a2.svg" alt="" style={{ width: 16, height: 16 }} />}
                        <span className={frame.cap}>{channels.map((channel) => channel === 'phone' ? t('pointDetails.phone') : 'WhatsApp').join(', ')}</span>
                        {waiting && (
                          <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}>
                            <SellerIcon name="clock" size={14} />{t('pointDetails.waiting').toLowerCase()}
                          </span>
                        )}
                      </div>
                    ) : detailsLoaded && point && !point.contacts.telegramLinked ? (
                      <p className={frame.cap}>{t('pointDetails.none')}</p>
                    ) : null}
                    {!location.geo && <p className={frame.cap}>{t('points.geoNotSet')}</p>}
                    {point?.openingHoursNeedsReview && (
                      <span className={`${frame.pointBadge} ${frame.pointBadgeWarn}`}>
                        <SellerIcon name="clock" size={14} />{t('pointDetails.hoursReviewBadge')}
                      </span>
                    )}
                  </div>
                  <span className={frame.chev} aria-hidden="true"><SellerIcon name="right" /></span>
                </button>
                <div className={frame.pointActs}>
                  <Link className={frame.pointProductsLink} href={`/seller/points/${location.id}/products?from=points`} data-testid={`point-products-${location.id}`}>
                    <SellerIcon name="grid" size={18} />
                    <span aria-busy={!countsLoaded && !countsError}>{countsLoaded && cardCounts.has(location.id)
                      ? t('points.products', { count: cardCounts.get(location.id)! }) : t('points.productsLabel')}</span>
                    <SellerIcon name="right" size={18} />
                  </Link>
                  <button type="button" className={`btn btn-g ${frame.pointActBtn}`} onClick={() => addProducts(location)}
                    aria-haspopup={canChooseMethod ? 'dialog' : undefined} data-testid={`add-products-${location.id}`}>
                    <SellerIcon name="plus" size={18} />{t('points.addProducts')}
                  </button>
                </div>
              </article>
            );
          })}
          <button type="button" className={`btn btn-o w ${frame.pointAddBtn}`} onClick={beginAdd}>
            <SellerIcon name="plus" size={20} />{t('points.add')}
          </button>
        </main>
      )}
      {statusToast}
      {addProductsSheet}
      <Nav active="points" />
    </Phone>
  );
}

type NearbyResult = AddressMatch | 'none' | 'error';

async function nearestAddress(pin: LocationGeo, signal: AbortSignal): Promise<NearbyResult> {
  try {
    const query = new URLSearchParams({ lat: String(pin.latitude), lng: String(pin.longitude) });
    const response = await fetch(`/api/seller/locations/reverse-geocode?${query}`, {
      cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok) return 'error';
    const { nearest } = await response.json() as { nearest: AddressMatch | null };
    return nearest ?? 'none';
  } catch {
    return 'error';
  }
}

function MapCheck({ pin }: { pin: LocationGeo }) {
  const { t } = useSellerI18n();
  const { latitude, longitude } = pin;
  return (
    <a className={frame.mapLink} target="_blank" rel="noopener noreferrer"
      href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`}
      style={{ gap: 6 }}>
      {t('points.mapCheck')}
      <SellerIcon name="external" size={16} />
    </a>
  );
}

function ManualGeoSheet({ pin, onClose, onConfirm }: {
  pin: LocationGeo | null;
  onClose: () => void;
  onConfirm: (value: LocationGeo, controller: AbortController, lookup?: Promise<NearbyResult>) => void;
}) {
  const { t } = useSellerI18n();
  const id = useId();
  const [input, setInput] = useState('');
  const [coordinates, setCoordinates] = useState(false);
  const [manualGeoError, setManualGeoError] = useState<MessageKey | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<LocationGeo | null>(null);
  const request = useRef<AbortController | null>(null);
  const nearby = useRef<Promise<NearbyResult> | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);

  async function change(value: string, raw: boolean) {
    request.current?.abort();
    request.current = null;
    nearby.current = undefined;
    setCoordinates(raw);
    setInput(value);
    setManualGeoError(null);
    setPreview(null);
    setLoading(false);
    if (!value.trim()) return;
    const inspected = inspectManualLocationInput(value);
    if (inspected.kind === 'parsed') {
      setPreview(inspected.value);
      return;
    }
    if (inspected.kind !== 'short_link' || raw) {
      setManualGeoError('points.mapInvalid');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const response = await fetch('/api/seller/locations/resolve-map-link', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: value.trim() }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error();
      const result = await response.json() as { resolved: true; location: LocationGeo } | { resolved: false; reason: string };
      if (controller.signal.aborted) return;
      if (result.resolved) {
        setPreview(result.location);
        nearby.current = nearestAddress(result.location, controller.signal);
      } else {
        setManualGeoError(result.reason === 'unresolved_short_link' ? 'points.mapShortError'
          : result.reason === 'network_unavailable' ? 'points.mapOffline' : 'points.mapInvalid');
      }
    } catch {
      if (!controller.signal.aborted) setManualGeoError('points.mapOffline');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function confirm() {
    if (!preview) {
      setManualGeoError(manualGeoError ?? 'points.mapInvalid');
      return;
    }
    // Transfer any in-flight lookup to the form. Closing the sheet otherwise cancels it.
    const controller = request.current ?? new AbortController();
    request.current = null;
    onConfirm(preview, controller, nearby.current);
    onClose();
  }

  const invalid = manualGeoError !== null;
  return (
    <Sheet title={t('points.mapAction')} onClose={onClose} closeLabel={t('cabinet.close')} describedBy={`${id}-hint`}>
      <div className="fld">
        <label htmlFor={id}>{t('points.mapLabel')}</label>
        <input id={id} className="inp" value={coordinates ? '' : input} inputMode="url"
          onChange={(event) => void change(event.target.value, false)} placeholder={t('points.mapPlaceholder')}
          maxLength={2048} autoComplete="off" spellCheck={false} aria-invalid={!coordinates && invalid}
          aria-describedby={`${id}-hint${!coordinates && invalid ? ` ${id}-error` : ''}`} data-autofocus />
        <span className="hint" id={`${id}-hint`}>{t('points.mapHelp')}</span>
        <div className={frame.mapLinks}>
          <a href="https://2gis.kz/" target="_blank" rel="noopener noreferrer">2GIS</a>
          <a href="https://yandex.kz/maps/" target="_blank" rel="noopener noreferrer">{t('points.mapYandex')}</a>
          <a href="https://www.google.com/maps/" target="_blank" rel="noopener noreferrer">Google Maps</a>
        </div>
      </div>
      <details className={frame.advancedGeo}>
        <summary>{t('points.mapCoordinates')}</summary>
        <div className="fld">
          <label htmlFor={`${id}-pair`}>{t('points.mapPair')}</label>
          <input id={`${id}-pair`} className="inp" value={coordinates ? input : ''} placeholder="43.238949, 76.889709"
            onChange={(event) => void change(event.target.value, true)} maxLength={80} autoComplete="off"
            aria-invalid={coordinates && invalid} aria-describedby={coordinates && invalid ? `${id}-error` : undefined} />
        </div>
      </details>
      {manualGeoError && <div className="emsg banner err" id={`${id}-error`} role="alert">{t(manualGeoError)}</div>}
      {loading && <p role="status">{t('points.mapLoading')}</p>}
      {preview ? (
        <div className={`card ${frame.confirmCard}`} role="status" data-testid="manual-geo-preview">
          <div className="ts">{t('points.mapPreview')}</div>
          <MapCheck pin={preview} />
          <span className={frame.cap}>{preview.latitude.toFixed(6)}, {preview.longitude.toFixed(6)}</span>
        </div>
      ) : pin && <MapCheck pin={pin} />}
      <button type="button" className="btn btn-p lg w" onClick={confirm} disabled={loading} aria-busy={loading}>{t('confirm.confirm')}</button>
      <button type="button" className="btn btn-g w" onClick={onClose}>{t('offerManage.cancel')}</button>
    </Sheet>
  );
}

// seller-ai-text-real-parser §16 / E4: products go to one named point; the existing manual editor and text list open
// with it selected. «Позже» ends here without adding anything.
export function AddProductsSheet({ location, methods, onSelect, onClose }: {
  location: Pick<LocationView, 'id' | 'name' | 'addressText'>;
  methods: readonly SellerInputMethod[];
  onSelect: (method: SellerInputMethod) => void;
  onClose: () => void;
}) {
  const { t } = useSellerI18n();
  return (
    <Sheet title={t('source.addTitle')} onClose={onClose} closeLabel={t('showcase.closeNotice')}>
      <div data-testid="add-products-sheet" className={frame.sourceList}>
        <div className={frame.sourcePointCard}>
          <div className={frame.pointPin} aria-hidden="true"><SellerIcon name="pin" size={20} /></div>
          <div className={frame.sourceBody}>
            <p className={frame.sourceHint} style={{ color: 'var(--ink)' }}>{t('points.addProductsHint', { name: location.name })}</p>
            <p className={frame.sourceHint}>{location.addressText}</p>
          </div>
        </div>
        <InputMethodCards methods={methods} onSelect={onSelect} testIds={{ manual: 'add-products-manual', text: 'add-products-text', voice: 'add-products-voice', photo: 'add-products-photo' }} />
        <button type="button" className="btn btn-g w" onClick={onClose}>{t('points.addLater')}</button>
      </div>
    </Sheet>
  );
}

export function InputMethodCards({ methods, onSelect, testIds }: {
  methods: readonly SellerInputMethod[];
  onSelect: (method: SellerInputMethod) => void;
  testIds: Partial<Record<SellerInputMethod, string>>;
}) {
  const { t } = useSellerI18n();
  return methods.map((method, index) => (
    <button key={method} type="button" className={frame.sourceCard} data-testid={testIds[method]}
      data-autofocus={index === 0 ? true : undefined}
      onClick={() => onSelect(method)}>
      <span className={frame.sourceIcon} aria-hidden="true">
        <SellerIcon name={method === 'price-list' ? 'layers' : method === 'manual' ? 'pencil' : method === 'voice' ? 'mic' : method === 'photo' ? 'camera' : 'list'} size={20} />
      </span>
      <span className={frame.sourceBody}>
        <span className={frame.sourceTitle}>{t(method === 'price-list' ? 'source.priceList' : `source.${method}`)}</span>
        <span className={frame.sourceHint}>{t(method === 'price-list' ? 'source.priceListHint' : `source.${method}Hint`)}</span>
      </span>
      <span className={frame.sourceChevron} aria-hidden="true"><SellerIcon name="right" size={20} /></span>
    </button>
  ));
}
