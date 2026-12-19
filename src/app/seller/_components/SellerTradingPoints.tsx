'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import type { OfferDraftView } from '@/modules/offers/drafts/offer-draft.contract';
import { pointProducts } from '@/modules/offers/point-products';
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { LocationGeo, LocationType, LocationView } from '@/modules/locations/contracts/location.contract';
import { parseManualLocationInput } from '@/modules/locations/contracts/manual-location-input';
import type { SellerView } from '@/modules/sellers/contracts/seller.contract';
import type { PointDetailsView } from '@/modules/locations/details/point-details.contract';
import { openingHoursSchema, unsetOpeningHours, type OpeningHours } from '@/modules/locations/hours/opening-hours';
import { OpeningHoursFields, PointContactStatus, PointContactsFields } from './PointDetailsFields';
import { formatPhone, type ContactsDraft } from './contact-chips';
import { InvalidTelegramUsernameError, normalizeTelegramUsername } from '@/modules/locations/details/telegram-username';
import { Bar, Ic, Nav, Phone, shakeErrors, Sheet, Toast, TOAST_MS } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import type { MessageKey } from '@/i18n/keys';
import { AddressSuggestionInput } from './AddressSuggestionInput';
import { MarketLocationFields, useMarketDirectory } from './MarketLocationFields';
import { emptyMarketDraft, marketDraftOf, marketPartsOf, marketPayload, type MarketDraft } from './market-draft';
import { isMarketLocationType } from '@/modules/locations/market/market-location';
import { formatMarketLocation } from '@/modules/locations/market/format-market-location';
import { availableSellerInputMethods, orderSellerInputMethods, readLastSellerInputMethod, saveLastSellerInputMethod, type SellerInputMethod } from './input-hub';

type ApiError = { error?: { code?: string; message?: string } };
type LocationResponse = { location?: LocationView } & ApiError;
type SellerResponse = { seller?: SellerView } & ApiError;

const typeLabelKeys: Record<LocationType, MessageKey> = {
  market: 'points.type.market', shop: 'points.type.shop', pavilion: 'points.type.pavilion', home: 'points.type.home', other: 'points.type.other',
};

// How saved contacts appear in the form: formatted numbers, "@username"; a copy for a new point leaves Telegram empty.
function contactsOf(source: PointDetailsView | undefined, copy = false): ContactsDraft {
  // A new point copies no contact (§18, PO 2026-10-22): «Телефон» starts with the login number, WhatsApp empty.
  const phone = copy ? undefined : source?.contacts.phone?.e164;
  const whatsapp = copy ? undefined : source?.contacts.whatsapp?.e164;
  const telegram = copy ? null : source?.contacts.telegram;
  return { phone: phone ? formatPhone(phone) : '', whatsapp: whatsapp ? formatPhone(whatsapp) : '', telegram: telegram ? '@' + telegram : '' };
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
  const [addressText, setAddressText] = useState(embeddedLocation?.addressText ?? '');
  const [addressDirectoryEntryId, setAddressDirectoryEntryId] = useState<string | null>(null);
  // B-MARKET-TEXT: the optional place inside a market (market and pavilion points, D-2 = A)
  const [market, setMarket] = useState<MarketDraft>(() => marketDraftOf(embeddedLocation?.market));
  // the directory is read for the form and, for the list, only when a point names a directory market
  const marketDirectory = useMarketDirectory(mode !== 'closed' || locations.some((location) => Boolean(location.market?.marketId)));
  const [submitting, setSubmitting] = useState(false);
  const [geoBusyId, setGeoBusyId] = useState<string | null>(null);
  const [manualGeoLocationId, setManualGeoLocationId] = useState<string | null>(null);
  const [manualGeoInput, setManualGeoInput] = useState('');
  const [manualGeoPreview, setManualGeoPreview] = useState<LocationGeo | null>(null);
  const [manualGeoInvalid, setManualGeoInvalid] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [details, setDetails] = useState<Map<string, PointDetailsView>>(new Map());
  const [contacts, setContacts] = useState<ContactsDraft>({ phone: '', whatsapp: '', telegram: '' });
  // §17: once the Seller edits «Телефон» (including clearing it), nothing refills it on this form.
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [telegramSuggestion, setTelegramSuggestion] = useState<string | null>(null);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  // §18: a point without earlier hours starts with every day «не указано»; nothing is invented.
  const [hours, setHours] = useState<OpeningHours>(unsetOpeningHours);
  const [hoursNeedsReview, setHoursNeedsReview] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  // Embedded in a card: contacts and hours must arrive before the point can be saved, and going back asks when changed.
  const [formReady, setFormReady] = useState(!embedded);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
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

  // Whether contacts and hours have arrived: a form opened before that loads them itself instead of the template.
  const [detailsLoaded, setDetailsLoaded] = useState(false);
  const loadDetails = useCallback(() => {
    const load = (async () => {
      try {
        const response = await fetch('/api/seller/points/details', { cache: 'no-store' });
        if (!response.ok) return null;
        const data = await response.json() as { points: PointDetailsView[]; telegramSuggestion?: string | null };
        const loaded = new Map(data.points.map((point) => [point.locationId, point]));
        setTelegramSuggestion(data.telegramSuggestion ?? null);
        setDetails(loaded);
        setDetailsLoaded(true);
        return loaded;
      } catch {
        // The cards still work without contacts and hours; the form falls back to the template.
        return null;
      }
    })();
    return load;
  }, []);

  async function detailsOf(locationId: string | undefined) {
    if (!locationId) return undefined;
    if (details.has(locationId) || detailsLoaded) return details.get(locationId);
    return (await loadDetails())?.get(locationId);
  }
  // seller-ai-text-real-parser §21: «Товары точки · N» — N counted by the same rule as the point's own list.
  const [cardCounts, setCardCounts] = useState<Map<string, number>>(new Map());
  const loadCardCounts = useCallback(async () => {
    try {
      const [offersResponse, draftsResponse] = await Promise.all([
        fetch('/api/seller/offers', { cache: 'no-store' }),
        fetch('/api/seller/drafts', { cache: 'no-store' }),
      ]);
      if (!offersResponse.ok || !draftsResponse.ok) return;
      const { offers } = await offersResponse.json() as { offers: SellerOfferView[] };
      const { drafts } = await draftsResponse.json() as { drafts: OfferDraftView[] };
      setCardCounts(new Map((seller?.locations ?? []).map((location) => [location.id, pointProducts(offers, drafts, location.id).total])));
    } catch {
      // The list works without the counts.
    }
  }, [seller]);
  const locationCount = locations.length;
  useEffect(() => {
    if (!seller || embedded) return;
    const timer = window.setTimeout(() => { void loadDetails(); void loadCardCounts(); }, 0);
    return () => window.clearTimeout(timer);
  }, [seller, embedded, locationCount, loadDetails, loadCardCounts]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(''), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  // A new point copies only the hours of the previous point (point-contacts-hours §2 as revised by §18); Telegram is only offered.
  function fillDetails(source: PointDetailsView | undefined, copy = false) {
    setContacts(contactsOf(source, copy));
    setPhoneTouched(false);
    setTelegramError(null);
    setHours(source?.openingHours ?? unsetOpeningHours());
    setHoursNeedsReview(source ? source.openingHoursNeedsReview : false);
  }

  function resetForm() {
    setName('');
    setType('shop');
    setAddressText('');
    setAddressDirectoryEntryId(null);
    setMarket(emptyMarketDraft());
    setEditingId(null);
    setError('');
  }

  async function beginAdd() {
    resetForm();
    // point-contacts-hours §2: a new point starts with the latest point's contacts and hours.
    const latest = locations.at(-1);
    const source = await detailsOf(latest?.id);
    fillDetails(source, true);
    setCopiedFrom(latest && source ? latest.name : null);
    setStatus('');
    setMode('add');
  }

  async function beginEdit(location: LocationView) {
    setName(location.name);
    setType(location.type);
    setAddressText(location.addressText);
    setAddressDirectoryEntryId(null);
    setMarket(marketDraftOf(location.market));
    setEditingId(location.id);
    fillDetails(await detailsOf(location.id));
    setCopiedFrom(null);
    setError('');
    setStatus('');
    setMode('edit');
  }

  function closeForm(result: 'saved' | 'cancelled' = 'cancelled') {
    resetForm();
    setMode('closed');
    onClose?.(result);
  }

  // §18: a NEW point's «Телефон» starts with the login number; a cleared field stays cleared.
  useEffect(() => {
    if (mode !== 'add' || phoneTouched || !loginPhone || contacts.phone.trim() !== '') return;
    const timer = window.setTimeout(() => setContacts((current) => (current.phone.trim() === '' ? { ...current, phone: formatPhone(loginPhone) } : current)), 0);
    return () => window.clearTimeout(timer);
  }, [mode, phoneTouched, loginPhone, contacts.phone]);

  function changeContacts(next: ContactsDraft) {
    if (next.phone !== contacts.phone) setPhoneTouched(true);
    if (next.telegram !== contacts.telegram) setTelegramError(null);
    setContacts(next);
  }

  const snapshot = () => JSON.stringify({ name: name.trim(), type, addressText: addressText.trim(), addressDirectoryEntryId, market: marketPayload(type, market), contacts, hours });
  const dirty = embedded && formReady && baseline !== null && snapshot() !== baseline;
  function goBack() {
    if (dirty) setConfirmDiscard(true);
    else closeForm();
  }
  const goBackRef = useRef(goBack);
  useEffect(() => { goBackRef.current = goBack; });

  // The parent card also listens for Escape. Capture it here first so a dirty point always gets its own confirmation.
  useEffect(() => {
    if (!embedded) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      goBackRef.current();
    }
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [embedded]);

  useEffect(() => {
    if (!editLocationId || !embeddedLocation) return;
    let alive = true;
    void loadDetails().then((loaded) => {
      if (!alive) return;
      // Never enable saving with fallback empties: that could erase the point's real contacts and hours.
      if (!loaded) {
        setError(t('seller.loadError'));
        return;
      }
      const source = loaded?.get(editLocationId);
      fillDetails(source);
      setBaseline(JSON.stringify({
        name: embeddedLocation.name.trim(),
        type: embeddedLocation.type,
        addressText: embeddedLocation.addressText.trim(),
        addressDirectoryEntryId: null,
        market: marketPayload(embeddedLocation.type, marketDraftOf(embeddedLocation.market)),
        contacts: contactsOf(source),
        hours: source?.openingHours ?? unsetOpeningHours(),
      }));
      setFormReady(true);
    });
    return () => { alive = false; };
    // The point is read once when the card opens its editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    let telegram: string | null;
    try {
      telegram = normalizeTelegramUsername(contacts.telegram);
    } catch (problem) {
      if (!(problem instanceof InvalidTelegramUsernameError)) throw problem;
      setTelegramError(t(problem.reason === 'invite' ? 'pointDetails.telegramInvite' : 'pointDetails.telegramInvalid'));
      setError(t('pointDetails.telegramFix'));
      return;
    }

    const previous = mode === 'edit' ? locations.find((location) => location.id === editingId) : undefined;
    setSubmitting(true);
    try {
      const firstSetup = !seller;
      const response = await fetch(firstSetup ? '/api/seller/setup' : mode === 'edit' ? `/api/seller/locations/${editingId}` : '/api/seller/locations', {
        method: mode === 'edit' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(firstSetup
          ? { seller: { displayName: sellerDisplayName.trim() || normalizedName }, location: { name: normalizedName, type, addressText: normalizedAddress, ...(addressDirectoryEntryId ? { addressDirectoryEntryId } : {}), ...marketPayload(type, market) } }
          : { name: normalizedName, type, addressText: normalizedAddress, ...(addressDirectoryEntryId ? { addressDirectoryEntryId } : {}), ...marketPayload(type, market) }),
      });
      const data = await response.json() as LocationResponse & SellerResponse;
      const savedSeller = firstSetup ? data.seller : null;
      const savedLocation = firstSetup ? savedSeller?.locations[0] : data.location;
      if (!response.ok || !savedLocation) {
        setError(data.error?.code === 'PILOT_SELLER_INVITE_ONLY' ? t('pilotSeller.inviteOnlyError') : t('points.saveError'));
        return;
      }

      const nextSeller = savedSeller ?? {
        ...seller!,
        locations: mode === 'edit'
          ? locations.map((location) => location.id === savedLocation.id ? savedLocation : location)
          : [...locations, savedLocation],
      };
      const detailsResponse = await fetch(`/api/seller/locations/${savedLocation.id}/details`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: contacts.phone.trim() || null, whatsapp: contacts.whatsapp.trim() || null, telegram, openingHours: hours }),
      });
      if (!detailsResponse.ok) {
        const detailsError = await detailsResponse.json().catch(() => ({})) as { error?: { code?: string } };
        onSellerChange(nextSeller);
        if (mode === 'add') { setMode('edit'); setEditingId(savedLocation.id); }
        if (detailsError.error?.code === 'INVALID_TELEGRAM') setTelegramError(t('pointDetails.telegramInvalid'));
        setError(detailsError.error?.code === 'INVALID_PHONE' ? t('error.INVALID_PHONE') : detailsError.error?.code === 'INVALID_TELEGRAM' ? t('pointDetails.telegramFix') : t('points.saveError'));
        return;
      }
      const savedDetails = (await detailsResponse.json() as { point: PointDetailsView }).point;
      setDetails((current) => new Map(current).set(savedLocation.id, savedDetails));
      onSellerChange(nextSeller);
      const addressChangedWithGeo = Boolean(previous?.geo && previous.addressText !== savedLocation.addressText);
      setStatus(addressChangedWithGeo
        ? t('points.addressGeoWarning')
        : mode === 'edit' ? t('points.saved') : t('points.added'));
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

  async function saveGeo(locationId: string, geo: LocationGeo) {
    setError('');
    setStatus('');
    setGeoBusyId(locationId);
    try {
      const response = await fetch(`/api/seller/locations/${locationId}/geo`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(geo),
      });
      const data = await response.json() as LocationResponse;
      if (!response.ok || !data.location) {
        setError(t('points.geoSaveError'));
        return false;
      }
      onSellerChange({
        ...seller!,
        locations: locations.map((location) => location.id === locationId ? data.location! : location),
      });
      setStatus(t('points.geoSaved'));
      return true;
    } catch {
      setError(t('points.geoSaveError'));
      return false;
    } finally {
      setGeoBusyId(null);
    }
  }

  function requestGeo(locationId: string) {
    setError('');
    setStatus('');
    if (!navigator.geolocation) {
      setError(t('points.unsupported'));
      return;
    }

    setGeoBusyId(locationId);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void saveGeo(locationId, { latitude: position.coords.latitude, longitude: position.coords.longitude });
      },
      (geoError) => {
        setGeoBusyId(null);
        setError(t(browserGeoErrorKey(geoError)));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function openManualGeo(locationId: string) {
    setManualGeoLocationId(locationId);
    setManualGeoInput('');
    setManualGeoPreview(null);
    setManualGeoInvalid(false);
    setError('');
    setStatus('');
  }

  function closeManualGeo() {
    setManualGeoLocationId(null);
    setManualGeoInput('');
    setManualGeoPreview(null);
    setManualGeoInvalid(false);
  }

  function changeManualGeo(value: string) {
    setManualGeoInput(value);
    const parsed = parseManualLocationInput(value);
    setManualGeoPreview(parsed ? { latitude: parsed.latitude, longitude: parsed.longitude } : null);
    setManualGeoInvalid(false);
    setError('');
  }

  async function confirmManualGeo() {
    if (!manualGeoLocationId || !manualGeoPreview) {
      setManualGeoInvalid(true);
      return;
    }
    if (await saveGeo(manualGeoLocationId, manualGeoPreview)) closeManualGeo();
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
    <div className={`banner err ${frame.notice} ${frame.noticeErr} ${frame.pointNoticeBanner}`} role="alert">
      <SellerIcon name="alert" size={20} /><p className="c" style={{ color: 'var(--ink)', flex: 1 }}>{error}</p>
    </div>
  );

  // AI-S12A · Point: one screen for a new or an existing point — name, place, contacts, opening hours.
  if (mode !== 'closed') {
    const editing = mode === 'edit' ? locations.find((location) => location.id === editingId) : undefined;
    const saved = editing ? details.get(editing.id)?.contacts : undefined;
    return (
      <Phone>
        <Bar title={editing?.name ?? t('points.new')} onBack={goBack} backDisabled={submitting} backLabel={embedded ? t('points.backToCard') : undefined} />
        <form id={`${ids}-form`} className={`body ${frame.formBody}`} onSubmit={submit} noValidate aria-label={mode === 'edit' ? t('points.edit') : t('points.new')}>
          {errorBanner}
          {embedded && <p className="c c2">{t('points.sharedHint')}</p>}
          {!seller && (
            <div className="fld">
              <label htmlFor="seller-display-name">{t('points.sellerName')}</label>
              <input id="seller-display-name" className="inp" value={sellerDisplayName} onChange={(event) => setSellerDisplayName(event.target.value)} maxLength={120} disabled={submitting} autoComplete="name" />
              <span className="hint">{t('points.sellerNameHelp')}</span>
            </div>
          )}
          <div className="fld">
            <label htmlFor="trading-location-name">{t('points.name')}</label>
            <input id="trading-location-name" className="inp" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} disabled={submitting} required />
            <span className="hint">{t('points.nameHint')}</span>
          </div>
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
          {isMarketLocationType(type) && (
            <MarketLocationFields idPrefix={ids} value={market} onChange={setMarket} markets={marketDirectory.markets} failed={marketDirectory.failed} disabled={submitting}
              onMarketChosen={(chosen) => {
                // only an empty address is filled with the market's address hint; it stays editable (no coordinates)
                if (addressText.trim() === '') {
                  setAddressText(chosen.addressText);
                  setAddressDirectoryEntryId(null);
                }
              }} />
          )}
          <div className="fld">
            <AddressSuggestionInput
              id="trading-location-address"
              label={t('points.address')}
              visibleLabel={t('points.where')}
              value={addressText}
              onChange={setAddressText}
              selectedEntryId={addressDirectoryEntryId}
              onSelectedEntryIdChange={setAddressDirectoryEntryId}
              placeholder={t('points.addressPlaceholder')}
              hint={t('point.addressHint')}
              disabled={submitting}
              required
              autoComplete="street-address"
            />
            {editing && (
              <div className={`card ${frame.detailActions}`} style={{ marginTop: 6 }}>
                <button type="button" className={`li ${frame.detailActionRow}`} disabled={geoBusyId === editing.id || submitting} onClick={() => requestGeo(editing.id)}>
                  <div className={frame.pointPin} aria-hidden="true">{geoBusyId === editing.id ? <span className="spin" /> : <Ic name="locate" />}</div>
                  <div className={frame.sourceBody}>
                    <div className={`ts ${frame.sourceTitle}`}>{geoBusyId === editing.id ? t('points.locating') : editing.geo ? t('points.geoUpdate') : t('points.geoUseMine')}</div>
                    <p className={frame.sourceHint}>{editing.geo ? t('points.geoSet') : t('points.geoOnce')}</p>
                  </div>
                  <SellerIcon name="right" />
                </button>
                <button type="button" className={`li ${frame.detailActionRow}`} disabled={geoBusyId === editing.id || submitting} onClick={() => openManualGeo(editing.id)}>
                  <div className={frame.pointPin} aria-hidden="true"><Ic name="link" /></div>
                  <div className={frame.sourceBody}>
                    <div className={`ts ${frame.sourceTitle}`}>{t('source.manual')}</div>
                    <p className={frame.sourceHint}>2GIS · Google Maps · Яндекс Карты</p>
                  </div>
                  <SellerIcon name="right" />
                </button>
              </div>
            )}
          </div>
          <PointContactsFields value={contacts} onChange={changeContacts} disabled={submitting} sourceName={mode === 'add' ? copiedFrom : null} saved={saved} loginPhone={loginPhone}
            telegramSuggestion={telegramSuggestion} telegramError={telegramError} />
          {editing && (['phone', 'whatsapp'] as const).map((channel) => {
            const contact = details.get(editing.id)?.contacts[channel];
            return contact && !contact.verified ? (
              <PointContactStatus key={channel} label={channel === 'phone' ? t('pointDetails.phone') : 'WhatsApp'} contact={contact}
                onVerified={() => { setStatus(t('pointDetails.verifiedStatus')); void loadDetails(); }} />
            ) : null;
          })}
          <OpeningHoursFields value={hours} onChange={setHours} disabled={submitting} needsReview={hoursNeedsReview} />
        </form>
        <div className="foot">
          <button type="submit" form={`${ids}-form`} className="btn btn-p lg w" disabled={submitting || !formReady} aria-busy={submitting}>
            {submitting && <span className="spin" />}{submitting ? t('points.saving') : t('points.save')}
          </button>
          <button type="button" className="btn btn-g w" onClick={goBack} disabled={submitting}>{t('offerManage.cancel')}</button>
        </div>
        {status && <Toast bottom={140}>{status}</Toast>}
        {confirmDiscard && (
          <Sheet title={t('card.discardTitle')} onClose={() => setConfirmDiscard(false)} role="alertdialog" closeButton={false} describedBy={`${ids}-discard`}>
            <p className="t c2" id={`${ids}-discard`}>{t('points.discardText')}</p>
            <button type="button" className="btn btn-p lg w" onClick={() => setConfirmDiscard(false)} data-autofocus>{t('card.keep')}</button>
            <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={() => { setConfirmDiscard(false); closeForm(); }}>{t('card.close')}</button>
          </Sheet>
        )}
        {manualGeoLocationId && (
          <Sheet title={t('points.where')} onClose={closeManualGeo} describedBy={`${ids}-manual-geo-hint`}>
            <div className="fld">
              <label htmlFor={`${ids}-manual-geo`}>{t('source.manual')}</label>
              <input id={`${ids}-manual-geo`} className={`inp${manualGeoInvalid ? ' er' : ''}`} value={manualGeoInput}
                onChange={(event) => changeManualGeo(event.target.value)} placeholder="43.238949, 76.889709"
                maxLength={2048} autoComplete="off" spellCheck={false} aria-invalid={manualGeoInvalid}
                aria-describedby={`${ids}-manual-geo-hint${manualGeoInvalid ? ` ${ids}-manual-geo-error` : ''}`} data-autofocus />
              <span className="hint" id={`${ids}-manual-geo-hint`}>2GIS · Google Maps · Яндекс Карты · 43.238949, 76.889709</span>
              {manualGeoInvalid && <div className="emsg" id={`${ids}-manual-geo-error`}><Ic name="alert" />{t('points.geoGeneric')}</div>}
            </div>
            {error && <div className={`banner err ${frame.notice} ${frame.noticeErr}`} role="alert"><SellerIcon name="alert" size={20} /><span>{error}</span></div>}
            {manualGeoPreview && (
              <div className={`card ${frame.confirmCard}`} role="status" data-testid="manual-geo-preview">
                <div className={`ts ${frame.sourceTitle}`}>{t('point.geoYes')}</div>
                <div className={`kv ${frame.confirmKv}`} style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <span>{t('points.where')}</span>
                  <span className="num" style={{ textAlign: 'left' }}>{manualGeoPreview.latitude.toFixed(6)}, {manualGeoPreview.longitude.toFixed(6)}</span>
                </div>
                <p className={frame.cap}>{t('points.geoSet')}</p>
              </div>
            )}
            <button type="button" className="btn btn-p lg w" onClick={() => void confirmManualGeo()}
              disabled={geoBusyId === manualGeoLocationId} aria-busy={geoBusyId === manualGeoLocationId}>
              {geoBusyId === manualGeoLocationId && <span className="spin" />}{t('confirm.confirm')}
            </button>
            <button type="button" className="btn btn-g w" onClick={closeManualGeo} disabled={geoBusyId === manualGeoLocationId}>{t('offerManage.cancel')}</button>
          </Sheet>
        )}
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
                    ) : (
                      <p className={frame.cap}>{t('pointDetails.none')}</p>
                    )}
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
                  <Link className={frame.pointProductsLink} href={`/seller/points/${location.id}/products`} data-testid={`point-products-${location.id}`}>
                    <SellerIcon name="grid" size={18} />
                    <span>{t('points.products', { count: cardCounts.get(location.id) ?? 0 })}</span>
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
    <Sheet title={t('points.addProductsTitle', { name: location.name })} hideTitle onClose={onClose} closeLabel={t('showcase.closeNotice')}>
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
  const [lastMethod] = useState(readLastSellerInputMethod);
  const ordered = orderSellerInputMethods(methods, lastMethod);
  return ordered.methods.map((method, index) => (
    <button key={method} type="button" className={frame.sourceCard} data-testid={testIds[method]}
      data-autofocus={index === 0 ? true : undefined}
      onClick={() => {
        saveLastSellerInputMethod(method);
        onSelect(method);
      }}>
      <span className={frame.sourceIcon} aria-hidden="true">
        <SellerIcon name={method === 'price-list' ? 'layers' : method === 'manual' ? 'pencil' : method === 'voice' ? 'mic' : method === 'photo' ? 'camera' : 'list'} size={20} />
      </span>
      <span className={frame.sourceBody}>
        <span className={frame.sourceTitle}>{t(method === 'price-list' ? 'source.priceList' : `source.${method}`)}</span>
        <span className={frame.sourceHint}>{t(method === 'price-list' ? 'source.priceListHint' : `source.${method}Hint`)}</span>
        {ordered.remembered === method && (
          <span className={frame.sourceLastChoice} data-testid="source-last-choice">{t('source.lastChoice')}</span>
        )}
      </span>
      <span className={frame.sourceChevron} aria-hidden="true"><SellerIcon name="right" size={20} /></span>
    </button>
  ));
}
