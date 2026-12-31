'use client';

import Link from 'next/link';
import { FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import {
  PRICE_UNIT_CODES,
  PRICE_UNIT_CUSTOM_MAX_LENGTH,
  PRICE_UNIT_LABELS,
} from '@/modules/offers/price-unit/price-unit';
import type { SellerChangeSetView } from '@/modules/seller-input/contracts/seller-change-set.contract';
import type { SellerView } from '@/modules/sellers/contracts/seller.contract';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import { revealSuggestion } from '@/app/(buyer)/_ui/product-suggestions';
import { Ic, shakeErrors, Sheet } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { emptyPriceUnitDraft, priceUnitDraftFrom, type PriceUnitDraft } from './PriceUnitField';
import { acceptAmountInput } from './card-editor-state';
import {
  buildBatchSubmitRequest,
  mapBatchServerError,
  validateBatchRows,
  type BatchAction,
  type BatchDraftRow,
  type BatchField,
  type BatchMode,
  type BatchRowErrors,
  type BatchServerErrorPayload,
} from './batch-table-model';
import styles from './SellerBatch.module.css';

type ApiError = { error?: BatchServerErrorPayload };
type OffersResponse = { offers?: SellerOfferView[] } & ApiError;
type CreateResponse = { changeSet?: SellerChangeSetView } & ApiError;
type CatalogSuggestion = { id: string; name: string };

let nextKey = 1;

function newAddRow(locationId: string): BatchDraftRow {
  return {
    key: nextKey++,
    action: 'create_offer',
    offerId: '',
    productName: '',
    locationId,
    priceAmount: '',
    priceUnit: emptyPriceUnitDraft,
    sellerComment: '',
    commentOpen: false,
  };
}

function newManageRow(): BatchDraftRow {
  return {
    key: nextKey++,
    action: 'update_offer',
    offerId: '',
    productName: '',
    locationId: '',
    priceAmount: '',
    priceUnit: emptyPriceUnitDraft,
    sellerComment: '',
    commentOpen: true,
  };
}

function fieldElementId(rowKey: number, field: BatchField): string {
  switch (field) {
    case 'product': return `batch-product-${rowKey}`;
    case 'offer': return `batch-offer-${rowKey}`;
    case 'price': return `batch-price-${rowKey}`;
    case 'unit': return `batch-unit-${rowKey}-custom`;
    case 'location': return `batch-location-${rowKey}`;
  }
}

function RowError({ id, children }: { id: string; children: string }) {
  return (
    <div id={id} className="emsg" role="alert">
      <Ic name="alert" />
      {children}
    </div>
  );
}

export function isBatchDirty(
  addRows: readonly BatchDraftRow[],
  manageRows: readonly BatchDraftRow[],
  defaultLocationId: string,
): boolean {
  const addDirty = addRows.some((row) =>
    row.productName.trim() !== ''
    || row.priceAmount.trim() !== ''
    || row.priceUnit.code !== ''
    || row.priceUnit.custom.trim() !== ''
    || row.sellerComment.trim() !== ''
    || (defaultLocationId === '' && row.locationId !== '')
    || (defaultLocationId !== '' && row.locationId !== defaultLocationId),
  );
  if (addDirty) return true;
  return manageRows.some((row) =>
    row.offerId !== ''
    || row.action !== 'update_offer'
    || row.priceAmount.trim() !== ''
    || row.priceUnit.code !== ''
    || row.priceUnit.custom.trim() !== ''
    || row.sellerComment.trim() !== '',
  );
}

function BatchProductInput({
  id,
  value,
  onChange,
  disabled,
  error,
  errorId,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
  error?: string;
  errorId: string;
}) {
  const { locale, t } = useSellerI18n();
  const listboxId = useId();
  const hintId = `${id}-hint`;
  const fieldRef = useRef<HTMLDivElement>(null);
  const touchRef = useRef(false);
  const scrolledRef = useRef(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  const query = value.trim();
  const open = focused && !dismissed && suggestions.length > 0;

  useEffect(() => {
    if (!focused || dismissed || query.length < 2) {
      const clearTimer = window.setTimeout(() => setSuggestions([]), 0);
      return () => window.clearTimeout(clearTimer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/catalog/suggestions?${new URLSearchParams({ q: query, locale })}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => response.ok ? (await response.json() as { suggestions?: CatalogSuggestion[] }).suggestions ?? [] : [])
        .then((next) => {
          if (!controller.signal.aborted) {
            setSuggestions(next);
            setActiveIndex(-1);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, locale, focused, dismissed]);

  useEffect(() => {
    if (!open) {
      scrolledRef.current = false;
      return;
    }
    if (scrolledRef.current || !touchRef.current) return;
    scrolledRef.current = true;
    fieldRef.current?.scrollIntoView({ block: 'start' });
  }, [open]);

  function choose(suggestion: CatalogSuggestion) {
    onChange(suggestion.name);
    setSuggestions([]);
    setDismissed(true);
    setActiveIndex(-1);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
    } else if (event.key === 'Enter' && activeIndex >= 0 && suggestions[activeIndex]) {
      event.preventDefault();
      choose(suggestions[activeIndex]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
      setActiveIndex(-1);
    }
  }

  return (
    <div ref={fieldRef} className={`fld ${styles.fieldWrap}`}>
      <label htmlFor={id}>{t('batch.catalogProduct')}</label>
      <input
        id={id}
        className={`inp${error ? ' er' : ''}`}
        value={value}
        onChange={(event) => {
          setDismissed(false);
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          touchRef.current = false;
        }}
        onPointerDown={(event) => {
          touchRef.current = event.pointerType === 'touch';
        }}
        placeholder={t('batch.productPlaceholder')}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${errorId} ${hintId}` : hintId}
        aria-required="true"
        disabled={disabled}
      />
      <span id={hintId} className="hint">{t('batch.catalogRequiredHint')}</span>
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={t('card.suggestions')}
          className={styles.suggestMenu}
          data-testid={`${id}-suggestions`}
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${listboxId}-opt-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              ref={index === activeIndex ? revealSuggestion : undefined}
              className={styles.suggestItem}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(suggestion);
              }}
            >
              <Ic name="search" className="c2 sm" />
              <span>{suggestion.name}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <RowError id={errorId}>{error}</RowError>}
    </div>
  );
}

export function SellerBatchChangeSetCreate({
  seller,
  initialMode = 'add',
  backHref = '/seller',
  registerLeaveHandler,
}: {
  seller: SellerView;
  initialMode?: BatchMode;
  backHref?: string;
  registerLeaveHandler?: (handler: ((href: string) => void) | null) => void;
}) {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const ids = useId();
  const automaticLocationId = seller.locations.length === 1 ? seller.locations[0]!.id : '';
  const [mode, setMode] = useState<BatchMode>(initialMode);
  const [sharedLocationId, setSharedLocationId] = useState<string>(automaticLocationId);
  const [overriddenLocationKeys, setOverriddenLocationKeys] = useState<Set<number>>(() => new Set());
  const [offers, setOffers] = useState<SellerOfferView[]>([]);
  const [addRows, setAddRows] = useState<BatchDraftRow[]>(() => [
    newAddRow(automaticLocationId),
    newAddRow(automaticLocationId),
  ]);
  const [manageRows, setManageRows] = useState<BatchDraftRow[]>(() => [
    newManageRow(),
    newManageRow(),
  ]);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const [rowErrors, setRowErrors] = useState<Record<number, BatchRowErrors>>({});
  const [pendingLeaveHref, setPendingLeaveHref] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const skipHistoryPopRef = useRef(false);

  const dirty = isBatchDirty(addRows, manageRows, automaticLocationId);

  function leaveConfirmed(targetHref: string) {
    skipHistoryPopRef.current = true;
    if (typeof window !== 'undefined' && window.history.state?.batchDraft === ids) {
      window.history.replaceState({ ...window.history.state, batchDraft: undefined }, '');
    }
    setPendingLeaveHref(null);
    router.push(targetHref);
  }

  function requestLeave(targetHref: string) {
    if (submittingRef.current) return;
    if (pendingLeaveHref) {
      setPendingLeaveHref(null);
      return;
    }
    if (dirty) setPendingLeaveHref(targetHref);
    else router.push(targetHref);
  }

  const requestLeaveRef = useRef(requestLeave);
  useEffect(() => { requestLeaveRef.current = requestLeave; });

  useEffect(() => {
    registerLeaveHandler?.((href) => requestLeaveRef.current(href));
    return () => registerLeaveHandler?.(null);
  }, [registerLeaveHandler]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      requestLeaveRef.current(backHref);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [backHref]);

  useEffect(() => {
    if (!dirty) return;
    skipHistoryPopRef.current = false;
    function warn(event: BeforeUnloadEvent) {
      if (submittingRef.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    const armBack = () => window.history.pushState({ ...window.history.state, batchDraft: ids }, '');
    function onBack() {
      armBack();
      requestLeaveRef.current(backHref);
    }
    armBack();
    window.addEventListener('popstate', onBack);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('beforeunload', warn);
      if (!skipHistoryPopRef.current && window.history.state?.batchDraft === ids) window.history.back();
    };
  }, [dirty, ids, backHref]);

  function handleSharedLocationChange(nextLocationId: string) {
    setSharedLocationId(nextLocationId);
    setAddRows((current) => current.map((row) =>
      overriddenLocationKeys.has(row.key) ? row : { ...row, locationId: nextLocationId },
    ));
    setBannerError('');
    setRowErrors((current) => {
      const next: Record<number, BatchRowErrors> = {};
      for (const [keyStr, errs] of Object.entries(current)) {
        const key = Number(keyStr);
        if (overriddenLocationKeys.has(key)) {
          next[key] = errs;
        } else {
          const rest = { ...errs };
          delete rest.location;
          if (Object.keys(rest).length > 0) next[key] = rest;
        }
      }
      return next;
    });
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/offers?locale=${locale}`, { cache: 'no-store' });
        const data = await response.json() as OffersResponse;
        if (!active) return;
        if (!response.ok || !data.offers) {
          setBannerError(t('batch.loadOffersError'));
          return;
        }
        setOffers(data.offers);
      } catch {
        if (active) setBannerError(t('batch.loadOffersError'));
      } finally {
        if (active) setLoadingOffers(false);
      }
    })();
    return () => { active = false; };
  }, [locale, t]);

  const rows = mode === 'add' ? addRows : manageRows;
  const setRows = mode === 'add' ? setAddRows : setManageRows;

  function clearFieldError(rowKey: number, fields: BatchField[]) {
    setBannerError('');
    setRowErrors((current) => {
      const existing = current[rowKey];
      if (!existing) return current;
      const nextRow: BatchRowErrors = { ...existing };
      for (const field of fields) delete nextRow[field];
      const next = { ...current };
      if (Object.keys(nextRow).length === 0) delete next[rowKey];
      else next[rowKey] = nextRow;
      return next;
    });
  }

  function updateRow(key: number, patch: Partial<BatchDraftRow>, clearedFields: BatchField[] = []) {
    setRows((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
    if (clearedFields.length > 0) clearFieldError(key, clearedFields);
  }

  function selectOffer(item: BatchDraftRow, offerId: string) {
    const offer = offers.find((candidate) => candidate.id === offerId);
    updateRow(
      item.key,
      {
        offerId,
        priceAmount: offer?.price?.amount ?? '',
        priceUnit: priceUnitDraftFrom(offer?.price?.unitChoice),
        sellerComment: offer?.sellerComment ?? '',
      },
      ['offer', 'price', 'unit'],
    );
  }

  function removeRow(key: number) {
    setRows((current) => current.length > 1 ? current.filter((candidate) => candidate.key !== key) : current);
    setRowErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setBannerError('');
  }

  function switchMode(nextMode: BatchMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    setRowErrors({});
    setBannerError('');
  }

  function focusInvalidField(rowKey: number | null, field: BatchField | null) {
    if (rowKey === null || field === null) return;
    const element = document.getElementById(fieldElementId(rowKey, field));
    if (element) {
      element.scrollIntoView({ block: 'center' });
      element.focus();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBannerError('');
    const validation = validateBatchRows(rows, offers);
    if (!validation.valid) {
      setRowErrors(validation.rowErrors);
      setBannerError(t('batch.errorSummary'));
      shakeErrors();
      focusInvalidField(validation.firstErrorKey, validation.firstErrorField);
      return;
    }

    setRowErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    let navigating = false;
    try {
      const request = buildBatchSubmitRequest(rows);
      const response = await fetch(request.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
      });
      const data = await response.json() as CreateResponse;
      if (!response.ok || !data.changeSet) {
        const mapped = mapBatchServerError(rows, data.error);
        setRowErrors(mapped.rowErrors);
        setBannerError(t(mapped.bannerKey));
        shakeErrors();
        focusInvalidField(mapped.focusRowKey, mapped.focusField);
        return;
      }
      skipHistoryPopRef.current = true;
      if (typeof window !== 'undefined' && window.history.state?.batchDraft === ids) {
        window.history.replaceState({ ...window.history.state, batchDraft: undefined }, '');
      }
      navigating = true;
      router.push(`/seller/change-sets/${data.changeSet.id}`);
    } catch {
      setBannerError(t('batch.createError'));
    } finally {
      if (!navigating) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }

  if (seller.locations.length === 0) {
    return (
      <div className={`card ${frame.confirmCard}`}>
        <h2 className="h3">{t('batch.changeSeveral')}</h2>
        <p className="c c2">{t('batch.addPointFirst')}</p>
        <Link className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href="/seller/points">
          {t('batch.openPoints')}
        </Link>
      </div>
    );
  }

  const manageEmpty = mode === 'manage' && !loadingOffers && offers.length === 0;
  const filledCount = rows.filter((row) =>
    row.action === 'create_offer' ? row.productName.trim() !== '' || row.priceAmount.trim() !== '' : row.offerId !== '',
  ).length;

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={mode === 'add' ? t('batch.changeSeveral') : t('batch.manageHeading')}>
      {mode === 'manage' && (
        <div className={styles.headerBlock}>
          <h2 id="seller-batch-heading" className={`h3 ${styles.heading}`}>
            {t('batch.manageHeading')}
          </h2>
          <p className={`c c2 ${styles.subtitle}`}>{t('batch.manageDescription')}</p>
        </div>
      )}

      {mode === 'add' && (
        seller.locations.length === 1 ? (
          <div className={styles.sharedPointRow} data-testid="batch-shared-point">
            <SellerIcon name="pin" size={18} className="c2" />
            <span className="ts">{t('batch.sharedPointAuto', { name: seller.locations[0]!.name })}</span>
          </div>
        ) : (
          <div className={`card ${styles.sharedPointCard}`} data-testid="batch-shared-point">
            <div className="fld">
              <label htmlFor="batch-shared-location">{t('batch.sharedPointLabel')}</label>
              <select
                id="batch-shared-location"
                className="inp"
                data-testid="batch-shared-location"
                value={sharedLocationId}
                onChange={(event) => handleSharedLocationChange(event.target.value)}
                disabled={submitting}
              >
                <option value="">{t('offerCreate.chooseLocation')}</option>
                {seller.locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </div>
          </div>
        )
      )}

      {manageEmpty ? (
        <div className={`card ${styles.emptyManage}`} data-testid="batch-manage-empty">
          <p className="t c2" style={{ margin: 0 }}>{t('batch.manageEmpty')}</p>
          <button
            type="button"
            className="btn btn-o"
            data-testid="batch-mode-add"
            style={{ alignSelf: 'flex-start', minHeight: 44 }}
            onClick={() => switchMode('add')}
          >
            {t('batch.modeAdd')}
          </button>
        </div>
      ) : (
        <>
          {rows.map((item, index) => {
            const errors = rowErrors[item.key] ?? {};
            const hasRowError = Object.keys(errors).length > 0;
            const unitId = `batch-unit-${item.key}`;
            const unitCustomId = `${unitId}-custom`;
            const priceErrorId = `batch-price-err-${item.key}`;
            const unitErrorId = `batch-unit-err-${item.key}`;
            const locationErrorId = `batch-location-err-${item.key}`;
            const offerErrorId = `batch-offer-err-${item.key}`;
            const productErrorId = `batch-product-err-${item.key}`;

            return (
              <article
                key={item.key}
                className={`card ${styles.rowCard}${hasRowError ? ` ${styles.rowCardError}` : ''}`}
                data-testid={`batch-item-${index}`}
                data-mode={mode}
              >
                <div className={styles.rowHeader}>
                  <h3 className={`ts ${styles.rowTitle}`}>{t('batch.changeNumber', { number: index + 1 })}</h3>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className={styles.removeBtn}
                      aria-label={t('batch.removeRowAria', { number: index + 1 })}
                      data-testid={`batch-remove-${index}`}
                      onClick={() => removeRow(item.key)}
                      disabled={submitting}
                    >
                      <SellerIcon name="close" size={16} />
                      <span>{t('batch.remove')}</span>
                    </button>
                  )}
                </div>

                {mode === 'add' ? (
                  <>
                    <BatchProductInput
                      id={`batch-product-${item.key}`}
                      value={item.productName}
                      onChange={(productName) => updateRow(item.key, { productName }, ['product'])}
                      disabled={submitting}
                      error={errors.product ? t(errors.product) : undefined}
                      errorId={productErrorId}
                    />

                    <div className={styles.priceUnitGrid}>
                      <div className="fld">
                        <label htmlFor={`batch-price-${item.key}`}>{t('offerCreate.price')}</label>
                        <input
                          id={`batch-price-${item.key}`}
                          className={`inp num${errors.price ? ' er' : ''}`}
                          value={item.priceAmount}
                          onChange={(event) => updateRow(
                            item.key,
                            { priceAmount: acceptAmountInput(item.priceAmount, event.target.value) },
                            ['price'],
                          )}
                          inputMode="decimal"
                          disabled={submitting}
                          placeholder={t('batch.pricePlaceholder')}
                          aria-required="true"
                          aria-invalid={errors.price ? true : undefined}
                          aria-describedby={errors.price ? priceErrorId : undefined}
                        />
                        {errors.price && <RowError id={priceErrorId}>{t(errors.price)}</RowError>}
                      </div>

                      <div className="fld">
                        <label htmlFor={unitId}>{t('offerCreate.unit')}</label>
                        <select
                          id={unitId}
                          className="inp"
                          value={item.priceUnit.code}
                          disabled={submitting}
                          onChange={(event) => {
                            const code = event.target.value as PriceUnitDraft['code'];
                            updateRow(
                              item.key,
                              { priceUnit: { code, custom: code === 'other' ? item.priceUnit.custom : '' } },
                              ['unit'],
                            );
                          }}
                        >
                          <option value="">{t('unit.none')}</option>
                          {PRICE_UNIT_CODES.map((code) => (
                            <option key={code} value={code}>{PRICE_UNIT_LABELS[locale][code]}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {item.priceUnit.code === 'other' && (
                      <div className={`fld ${styles.extraField}`}>
                        <label htmlFor={unitCustomId}>{t('unit.customLabel')}</label>
                        <input
                          id={unitCustomId}
                          className={`inp${errors.unit ? ' er' : ''}`}
                          value={item.priceUnit.custom}
                          onChange={(event) => updateRow(
                            item.key,
                            { priceUnit: { code: 'other', custom: event.target.value } },
                            ['unit'],
                          )}
                          maxLength={PRICE_UNIT_CUSTOM_MAX_LENGTH}
                          disabled={submitting}
                          placeholder={t('unit.customExample')}
                          aria-invalid={errors.unit ? true : undefined}
                          aria-describedby={errors.unit ? `${unitErrorId} ${unitCustomId}-hint` : `${unitCustomId}-hint`}
                          aria-required="true"
                        />
                        <span id={`${unitCustomId}-hint`} className="hint">{t('unit.customHint')}</span>
                        {errors.unit && <RowError id={unitErrorId}>{t(errors.unit)}</RowError>}
                      </div>
                    )}

                    {seller.locations.length > 1 && (
                      <div className={`fld ${styles.locationField}`}>
                        <label htmlFor={`batch-location-${item.key}`}>{t('review.point')}</label>
                        <select
                          id={`batch-location-${item.key}`}
                          className={`inp${errors.location ? ' er' : ''}`}
                          value={item.locationId}
                          onChange={(event) => {
                            const nextLoc = event.target.value;
                            setOverriddenLocationKeys((prev) => new Set(prev).add(item.key));
                            updateRow(item.key, { locationId: nextLoc }, ['location']);
                          }}
                          disabled={submitting}
                          aria-invalid={errors.location ? true : undefined}
                          aria-describedby={errors.location ? locationErrorId : undefined}
                          required
                        >
                          <option value="">{t('offerCreate.chooseLocation')}</option>
                          {seller.locations.map((location) => (
                            <option key={location.id} value={location.id}>{location.name}</option>
                          ))}
                        </select>
                        {errors.location && <RowError id={locationErrorId}>{t(errors.location)}</RowError>}
                      </div>
                    )}

                    {item.commentOpen ? (
                      <div className={`fld ${styles.commentField}`}>
                        <label htmlFor={`batch-comment-${item.key}`}>{t('offerCreate.comment')}</label>
                        <textarea
                          id={`batch-comment-${item.key}`}
                          className="inp ta"
                          value={item.sellerComment}
                          onChange={(event) => updateRow(item.key, { sellerComment: event.target.value })}
                          maxLength={500}
                          rows={2}
                          disabled={submitting}
                          placeholder={t('batch.noComment')}
                        />
                        {item.sellerComment.trim() === '' && (
                          <button
                            type="button"
                            className={styles.commentToggle}
                            onClick={() => updateRow(item.key, { commentOpen: false })}
                            disabled={submitting}
                          >
                            {t('batch.commentHide')}
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={styles.commentToggle}
                        data-testid={`batch-comment-toggle-${index}`}
                        onClick={() => updateRow(item.key, { commentOpen: true })}
                        disabled={submitting}
                      >
                        <Ic name="plus" className="sm" />
                        <span>{t('batch.commentAdd')}</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div className="fld">
                      <label htmlFor={`batch-action-${item.key}`}>{t('batch.action')}</label>
                      <select
                        id={`batch-action-${item.key}`}
                        className="inp"
                        value={item.action}
                        disabled={submitting}
                        onChange={(event) => {
                          const action = event.target.value as Exclude<BatchAction, 'create_offer'>;
                          updateRow(item.key, { action, offerId: '' }, ['offer', 'price', 'unit']);
                        }}
                      >
                        <option value="update_offer">{t('batch.updateOffer')}</option>
                        <option value="deactivate_offer">{t('batch.deactivateOffer')}</option>
                        <option value="activate_offer">{t('batch.activateOffer')}</option>
                      </select>
                    </div>

                    <div className="fld">
                      <label htmlFor={`batch-offer-${item.key}`}>{t('cabinet.offerField')}</label>
                      <select
                        id={`batch-offer-${item.key}`}
                        className={`inp${errors.offer ? ' er' : ''}`}
                        value={item.offerId}
                        onChange={(event) => selectOffer(item, event.target.value)}
                        disabled={submitting || loadingOffers}
                        aria-invalid={errors.offer ? true : undefined}
                        aria-describedby={errors.offer ? offerErrorId : undefined}
                      >
                        <option value="">{t('batch.chooseOffer')}</option>
                        {offers.map((offer) => (
                          <option key={offer.id} value={offer.id}>
                            {offer.product.name} · {offer.status === 'active' ? t('batch.active') : t('batch.inactive')}
                          </option>
                        ))}
                      </select>
                      {errors.offer && <RowError id={offerErrorId}>{t(errors.offer)}</RowError>}
                    </div>

                    {item.action === 'update_offer' && (
                      <>
                        <div className={styles.priceUnitGrid}>
                          <div className="fld">
                            <label htmlFor={`batch-price-${item.key}`}>{t('offerCreate.price')}</label>
                            <input
                              id={`batch-price-${item.key}`}
                              className={`inp num${errors.price ? ' er' : ''}`}
                              value={item.priceAmount}
                              onChange={(event) => updateRow(
                                item.key,
                                { priceAmount: acceptAmountInput(item.priceAmount, event.target.value) },
                                ['price'],
                              )}
                              inputMode="decimal"
                              disabled={submitting}
                              placeholder={t('batch.pricePlaceholder')}
                              aria-required="true"
                              aria-invalid={errors.price ? true : undefined}
                              aria-describedby={errors.price ? priceErrorId : undefined}
                            />
                            {errors.price && <RowError id={priceErrorId}>{t(errors.price)}</RowError>}
                          </div>

                          <div className="fld">
                            <label htmlFor={unitId}>{t('offerCreate.unit')}</label>
                            <select
                              id={unitId}
                              className="inp"
                              value={item.priceUnit.code}
                              disabled={submitting}
                              onChange={(event) => {
                                const code = event.target.value as PriceUnitDraft['code'];
                                updateRow(
                                  item.key,
                                  { priceUnit: { code, custom: code === 'other' ? item.priceUnit.custom : '' } },
                                  ['unit'],
                                );
                              }}
                            >
                              <option value="">{t('unit.none')}</option>
                              {PRICE_UNIT_CODES.map((code) => (
                                <option key={code} value={code}>{PRICE_UNIT_LABELS[locale][code]}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {item.priceUnit.code === 'other' && (
                          <div className={`fld ${styles.extraField}`}>
                            <label htmlFor={unitCustomId}>{t('unit.customLabel')}</label>
                            <input
                              id={unitCustomId}
                              className={`inp${errors.unit ? ' er' : ''}`}
                              value={item.priceUnit.custom}
                              onChange={(event) => updateRow(
                                item.key,
                                { priceUnit: { code: 'other', custom: event.target.value } },
                                ['unit'],
                              )}
                              maxLength={PRICE_UNIT_CUSTOM_MAX_LENGTH}
                              disabled={submitting}
                              placeholder={t('unit.customExample')}
                              aria-invalid={errors.unit ? true : undefined}
                              aria-describedby={errors.unit ? `${unitErrorId} ${unitCustomId}-hint` : `${unitCustomId}-hint`}
                              aria-required="true"
                            />
                            <span id={`${unitCustomId}-hint`} className="hint">{t('unit.customHint')}</span>
                            {errors.unit && <RowError id={unitErrorId}>{t(errors.unit)}</RowError>}
                          </div>
                        )}

                        <div className={`fld ${styles.commentField}`}>
                          <label htmlFor={`batch-comment-${item.key}`}>{t('offerCreate.comment')}</label>
                          <textarea
                            id={`batch-comment-${item.key}`}
                            className="inp ta"
                            value={item.sellerComment}
                            onChange={(event) => updateRow(item.key, { sellerComment: event.target.value })}
                            maxLength={500}
                            rows={2}
                            disabled={submitting}
                            placeholder={t('batch.noComment')}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}
              </article>
            );
          })}

          <button
            type="button"
            className={`btn btn-o w ${frame.pointAddBtn}`}
            data-testid="batch-add-row"
            onClick={() => setRows((current) => [
              ...current,
              mode === 'add' ? newAddRow(sharedLocationId || automaticLocationId) : newManageRow(),
            ])}
            disabled={submitting}
          >
            <Ic name="plus" className="sm" />
            {mode === 'add' ? t('batch.addChange') : t('batch.addManageRow')}
          </button>

          {bannerError && (
            <div className={`banner err ${frame.notice} ${frame.noticeErr} ${frame.pointNoticeBanner}`} role="alert">
              <SellerIcon name="alert" size={20} />
              <p className="c" style={{ color: 'var(--ink)', flex: 1 }}>{bannerError}</p>
            </div>
          )}

          <button
            type="submit"
            className={`btn btn-p lg w ${styles.submitBtn}`}
            data-testid="batch-submit"
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting && <span className="spin" />}
            {submitting ? t('batch.creating') : filledCount > 0 ? t('batch.reviewCount', { count: filledCount }) : t('batch.review')}
          </button>
        </>
      )}

      <div className={styles.secondaryLinks}>
        {mode === 'add' ? (
          <button
            type="button"
            className={`btn btn-g w ${styles.modeSwitchBtn}`}
            data-testid="batch-mode-manage"
            onClick={() => switchMode('manage')}
            disabled={submitting}
          >
            {t('batch.switchToManage')}
          </button>
        ) : (
          <button
            type="button"
            className={`btn btn-g w ${styles.modeSwitchBtn}`}
            data-testid="batch-mode-add"
            onClick={() => switchMode('add')}
            disabled={submitting}
          >
            {t('batch.switchToAdd')}
          </button>
        )}
        {offers.length > 0 && (
          <Link
            href="/seller/price-list"
            className={styles.shortcut}
            data-testid="batch-price-list-link"
            onClick={(event) => {
              if (dirty) {
                event.preventDefault();
                requestLeave('/seller/price-list');
              }
            }}
          >
            <SellerIcon name="list" size={20} className="c2" />
            <div className={styles.shortcutBody}>
              <span className={styles.shortcutTitle}>{t('batch.priceListShortcut')}</span>
              <span className={styles.shortcutHint}>{t('batch.priceListShortcutHint')}</span>
            </div>
            <SellerIcon name="right" size={18} className="c2" />
          </Link>
        )}
      </div>

      {pendingLeaveHref && (
        <Sheet title={t('batch.discardTitle')} onClose={() => setPendingLeaveHref(null)} role="alertdialog" closeButton={false} describedBy={`${ids}-discard`}>
          <p className="t c2" id={`${ids}-discard`}>{t('batch.discardText')}</p>
          <button type="button" className="btn btn-p lg w" onClick={() => setPendingLeaveHref(null)} data-autofocus>{t('card.keep')}</button>
          <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={() => leaveConfirmed(pendingLeaveHref)}>{t('card.leaveWithoutSaving')}</button>
        </Sheet>
      )}
    </form>
  );
}
