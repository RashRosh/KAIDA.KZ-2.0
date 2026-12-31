'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import type { MessageKey } from '@/i18n/keys';
import type { SellerOfferView } from '@/modules/offers/contracts/seller-offer.contract';
import { PRICE_UNIT_LABELS } from '@/modules/offers/price-unit/price-unit';
import type { SellerChangeSetView } from '@/modules/seller-input/contracts/seller-change-set.contract';
import type { SellerView } from '@/modules/sellers/contracts/seller.contract';
import { SellerIcon } from '../_kaida/SellerIcon';
import { useSellerNav, type NavTarget } from '../_kaida/SellerNavContext';
import { Bar, LoadError, LoginRequired, Phone, Sheet, SkeletonRows } from '../_kaida/ui';
import { Nav } from '../_kaida/SellerNav';
import frame from '../_kaida/seller-screen.module.css';
import {
  buildPriceListRows,
  buildPriceListSubmitRequest,
  computeRowChange,
  type PriceListDraft,
  type PriceListRow,
} from './price-list-model';
import styles from './price-list.module.css';

type LoadState =
  | { kind: 'loading' | 'anonymous' | 'error' }
  | { kind: 'ready'; rows: PriceListRow[]; locations: SellerView['locations'] };
type SubmitError = Extract<MessageKey, 'priceList.submitError' | 'priceList.conflictError'>;
const empty: Extract<LoadState, { kind: 'ready' }> = { kind: 'ready', rows: [], locations: [] };

export function summarizePriceListEdits(
  edits: ReadonlyArray<{ row: PriceListRow; change: ReturnType<typeof computeRowChange> }>,
  visibleIds: ReadonlySet<string>,
) {
  const dirtyRows = edits.filter(({ change }) => change.kind !== 'unchanged');
  const validChanges = dirtyRows
    .map(({ change }) => change)
    .filter((change) => change.kind !== 'unchanged' && change.kind !== 'invalid');
  const hiddenEditedCount = dirtyRows.filter(({ row }) => !visibleIds.has(row.offerId)).length;
  const hiddenValidCount = dirtyRows.filter(
    ({ row, change }) => change.kind !== 'invalid' && !visibleIds.has(row.offerId),
  ).length;
  return {
    dirty: dirtyRows.length > 0,
    totalDirtyCount: dirtyRows.length,
    validChanges,
    validCount: validChanges.length,
    hiddenEditedCount,
    hiddenValidCount,
    hasInvalid: dirtyRows.some(({ change }) => change.kind === 'invalid'),
  };
}

export function SellerPriceList() {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const ids = useId();
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, PriceListDraft>>({});
  const [search, setSearch] = useState('');
  const [point, setPoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SubmitError | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<NavTarget | null>(null);
  const { registerNavGuard, requestAddProduct } = useSellerNav();
  const submitting = useRef(false);
  const skipHistoryPopRef = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const signal = new AbortController();
    void (async () => {
      try {
        const options = { cache: 'no-store' as const, signal: signal.signal };
        const [me, offers] = await Promise.all([
          fetch(`/api/seller/me?locale=${locale}`, options),
          fetch(`/api/seller/offers?locale=${locale}`, options),
        ]);
        if (signal.signal.aborted) return;
        if (me.status === 401 || offers.status === 401) {
          setLoad({ kind: 'anonymous' });
          return;
        }
        if (!me.ok) throw new Error('Seller load failed');
        const { seller } = await me.json() as { seller: SellerView | null };
        if (signal.signal.aborted) return;
        if (!seller) {
          setLoad(empty);
          return;
        }
        if (!offers.ok) throw new Error('Offers load failed');
        const { offers: owned } = await offers.json() as { offers: SellerOfferView[] };
        if (!signal.signal.aborted) setLoad({ kind: 'ready', rows: buildPriceListRows(owned), locations: seller.locations });
      } catch {
        if (!signal.signal.aborted) setLoad({ kind: 'error' });
      }
    })();
    return () => signal.abort();
  }, [locale, attempt]);

  function reload() {
    setDrafts({});
    setError(null);
    setLoad({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }

  const { rows, locations } = load.kind === 'ready' ? load : empty;
  const selectedPoint = locations.some((location) => location.id === point) ? point : null;
  const query = rows.length >= 2 ? search.trim().toLocaleLowerCase(locale) : '';
  const edits = rows.map((row) => {
    const draft = drafts[row.offerId] ?? { active: row.initialActive, price: row.initialPriceAmount ?? '' };
    return { row, draft, change: computeRowChange(row, draft) };
  });
  const visible = edits.filter(({ row }) => (!selectedPoint || row.locationId === selectedPoint)
    && (!query || row.title.toLocaleLowerCase(locale).includes(query) || row.locationName.toLocaleLowerCase(locale).includes(query)));
  const visibleIds = new Set(visible.map(({ row }) => row.offerId));
  const summary = summarizePriceListEdits(edits, visibleIds);
  const changes = summary.validChanges;
  const count = summary.validCount;
  const dirty = load.kind === 'ready' && summary.dirty;
  const invalid = summary.hasInvalid;
  const hiddenInvalid = invalid && !visible.some(({ change }) => change.kind === 'invalid');
  const conflicted = error === 'priceList.conflictError';

  function cancelDiscard() {
    setPendingTarget(null);
    setConfirmDiscard(false);
  }

  function leaveConfirmed() {
    skipHistoryPopRef.current = true;
    if (typeof window !== 'undefined' && window.history.state?.priceListDraft === ids) {
      window.history.replaceState({ ...window.history.state, priceListDraft: undefined }, '');
    }
    const target = pendingTarget;
    setPendingTarget(null);
    setConfirmDiscard(false);
    if (target?.kind === 'add') {
      setDrafts({});
      requestAddProduct({ skipGuard: true });
      return;
    }
    router.push(target?.kind === 'href' ? target.href : '/seller');
  }

  function requestLeave() {
    if (busy || submitting.current) return;
    if (confirmDiscard) {
      cancelDiscard();
      return;
    }
    if (dirty) {
      setPendingTarget({ kind: 'href', href: '/seller' });
      setConfirmDiscard(true);
    } else {
      router.push('/seller');
    }
  }

  useEffect(() => {
    if (!dirty) {
      registerNavGuard(null);
      return;
    }
    registerNavGuard((target) => {
      if (busy || submitting.current) return true;
      setPendingTarget(target);
      setConfirmDiscard(true);
      return true;
    });
    return () => registerNavGuard(null);
  }, [dirty, busy, registerNavGuard]);

  const requestLeaveRef = useRef(requestLeave);
  useEffect(() => { requestLeaveRef.current = requestLeave; });

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      requestLeaveRef.current();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    skipHistoryPopRef.current = false;
    function warn(event: BeforeUnloadEvent) {
      if (submitting.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    const armBack = () => window.history.pushState({ ...window.history.state, priceListDraft: ids }, '');
    function onBack() {
      armBack();
      requestLeaveRef.current();
    }
    armBack();
    window.addEventListener('popstate', onBack);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('beforeunload', warn);
      if (!skipHistoryPopRef.current && window.history.state?.priceListDraft === ids) window.history.back();
    };
  }, [dirty, ids]);

  function resetFilters() {
    setSearch('');
    setPoint(null);
    searchInput.current?.focus();
  }

  function changeDraft(offerId: string, draft: PriceListDraft) {
    setDrafts((current) => ({ ...current, [offerId]: draft }));
    setError((current) => current === 'priceList.submitError' ? null : current);
  }

  function resetDraft(offerId: string) {
    setDrafts((current) => {
      if (!(offerId in current)) return current;
      const next = { ...current };
      delete next[offerId];
      return next;
    });
    setError((current) => current === 'priceList.submitError' ? null : current);
  }

  function focusNextPriceInput(currentInput: HTMLInputElement) {
    const container = listRef.current;
    if (!container) return;
    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-price-input="true"]:not(:disabled)'));
    const index = inputs.indexOf(currentInput);
    if (index >= 0 && index + 1 < inputs.length) {
      const nextInput = inputs[index + 1]!;
      nextInput.focus();
      nextInput.select();
    }
  }

  async function submit() {
    if (submitting.current || invalid || !count || conflicted) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    let navigating = false;
    try {
      const request = buildPriceListSubmitRequest(changes);
      const endpoint = request.kind === 'single'
        ? `/api/seller/offers/${request.offerId}/change-sets`
        : '/api/seller/change-sets/batch';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
      });
      if (response.status === 401) {
        setLoad({ kind: 'anonymous' });
        return;
      }
      if (response.status === 409) {
        setError('priceList.conflictError');
        return;
      }
      if (!response.ok) throw new Error('Price list proposal failed');
      const { changeSet } = await response.json() as { changeSet: SellerChangeSetView };
      if (!changeSet?.id) throw new Error('Price list proposal missing');
      const params = new URLSearchParams({ review: '/seller/price-list', back: '/seller' });
      skipHistoryPopRef.current = true;
      if (typeof window !== 'undefined' && window.history.state?.priceListDraft === ids) {
        window.history.replaceState({ ...window.history.state, priceListDraft: undefined }, '');
      }
      router.push(`/seller/change-sets/${changeSet.id}?${params}`);
      navigating = true;
    } catch {
      setError('priceList.submitError');
    } finally {
      if (!navigating) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <Phone>
      <Bar title={t('priceList.title')} onBack={requestLeave} backDisabled={busy} backLabel={t('editor.back')} />
      {load.kind === 'anonymous' ? <LoginRequired /> : (
        <main className={`body ${frame.list} ${styles.screen}`} aria-busy={busy || load.kind === 'loading' || undefined}>
          {load.kind === 'loading' && <SkeletonRows />}
          {load.kind === 'error' && <LoadError title={t('priceList.loadError')} onRetry={reload} />}
          {load.kind === 'ready' && (rows.length === 0 ? (
            <section className={`card ${styles.empty}`}>
              <h2 className="h3">{t('priceList.emptyTitle')}</h2>
              <p className="t c2">{t('priceList.emptyText')}</p>
            </section>
          ) : (
            <>
              {(rows.length >= 2 || locations.length >= 2) && (
                <div className={`${frame.showcaseFilters} ${styles.filtersBar}`}>
                  {rows.length >= 2 && (
                    <div>
                      <label className={`vh ${frame.showcaseSearchLabel}`} htmlFor="price-list-search">{t('priceList.searchLabel')}</label>
                      <div className={frame.showcaseSearchField}>
                        <SellerIcon name="search" size={20} />
                        <input id="price-list-search" ref={searchInput} type="search" value={search}
                          placeholder={t('priceList.searchPlaceholder')} onChange={(event) => setSearch(event.target.value)} />
                      </div>
                    </div>
                  )}
                  {locations.length >= 2 && (
                    <div className={frame.showcasePoints} role="group" aria-label={t('showcase.filterPoints')}>
                      <button type="button" className={frame.showcaseChip} aria-pressed={selectedPoint === null} onClick={() => setPoint(null)}>
                        {t('priceList.allPoints')}
                      </button>
                      {locations.map((location) => (
                        <button key={location.id} type="button" className={frame.showcaseChip}
                          aria-pressed={selectedPoint === location.id} onClick={() => setPoint(location.id)}>
                          {location.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {visible.length === 0 && (
                <div className={styles.empty}>
                  <p className="t c2" role="status">{t('priceList.noMatches')}</p>
                  <button type="button" className={styles.action} onClick={resetFilters}>{t('priceList.resetFilters')}</button>
                </div>
              )}
              {visible.length > 0 && (
                <div ref={listRef} className={styles.listCard}>
                  <div className={styles.tableHead} aria-hidden="true">
                    <span>{t('card.name')}</span>
                    <span>{t('card.price')}</span>
                    <span>{t('priceList.statusOn')}</span>
                    <span>{t('batch.action')}</span>
                  </div>
                  {visible.map(({ row, draft, change }) => (
                    <PriceListItem key={row.offerId} row={row} draft={draft} multiPoint={locations.length >= 2}
                      invalid={change.kind === 'invalid'} changed={change.kind !== 'unchanged'} busy={busy}
                      onChange={(next) => changeDraft(row.offerId, next)}
                      onReset={() => resetDraft(row.offerId)}
                      onEnterNext={focusNextPriceInput} />
                  ))}
                </div>
              )}
            </>
          ))}
        </main>
      )}
      {load.kind === 'ready' && rows.length > 0 && (
        <div className={`foot ${styles.foot}`}>
          <div className={styles.footBar}>
            {error && (
              <div className={styles.submitError}>
                <p className="t" role="alert">{t(error)}</p>
                {conflicted && <button type="button" className={styles.action} onClick={reload}>{t('priceList.refresh')}</button>}
              </div>
            )}
            {hiddenInvalid && (
              <div className={styles.submitError}>
                <p className="t" role="alert">{t('priceList.invalidPrice')}</p>
                <button type="button" className={styles.action} onClick={resetFilters}>{t('priceList.resetFilters')}</button>
              </div>
            )}
            <p className="c c2 num" role="status" data-testid="price-list-status">
              {summary.totalDirtyCount > 0 && summary.hiddenEditedCount > 0
                ? t('priceList.modifiedWithHidden', { count: summary.totalDirtyCount, hidden: summary.hiddenEditedCount })
                : t(count ? 'priceList.modifiedCount' : 'priceList.noChanges', { count })}
            </p>
            <button type="button" className={`btn btn-p lg w ${styles.submit}`} data-testid="price-list-submit"
              onClick={() => void submit()} disabled={!count || invalid || busy || conflicted} aria-busy={busy || undefined}>
              {busy ? t('priceList.submitting') : t('priceList.review', { count })}
            </button>
          </div>
        </div>
      )}
      {confirmDiscard && (
        <Sheet title={t('priceList.discardTitle')} onClose={cancelDiscard} role="alertdialog" closeButton={false} describedBy={`${ids}-discard`}>
          <p className="t c2" id={`${ids}-discard`}>{t('priceList.discardText')}</p>
          <button type="button" className="btn btn-p lg w" onClick={cancelDiscard} data-autofocus>{t('card.keep')}</button>
          <button type="button" className="btn btn-g w" style={{ color: 'var(--danger)' }} onClick={leaveConfirmed}>{t('card.leaveWithoutSaving')}</button>
        </Sheet>
      )}
      <Nav active="prices" />
    </Phone>
  );
}

function PriceListItem({ row, draft, multiPoint, changed, invalid, busy, onChange, onReset, onEnterNext }: {
  row: PriceListRow;
  draft: PriceListDraft;
  multiPoint: boolean;
  changed: boolean;
  invalid: boolean;
  busy: boolean;
  onChange: (draft: PriceListDraft) => void;
  onReset: () => void;
  onEnterNext: (input: HTMLInputElement) => void;
}) {
  const { locale, t } = useSellerI18n();
  const info = [multiPoint ? row.locationName : null, row.packLabel].filter(Boolean).join(' · ');
  const errorId = `price-list-error-${row.offerId}`;
  const unit = row.priceUnitLabel ?? (locale === 'ru' ? 'ед.' : PRICE_UNIT_LABELS.kk.piece);
  const changedText = t('priceList.modifiedCount', { count: 1 }).split(':')[0]!;
  return (
    <article className={styles.row} data-changed={changed || undefined} data-testid={`price-list-row-${row.offerId}`}>
      <div className={styles.rowHeader}>
        <div className={styles.rowDetails}>
          <h2>{row.title}</h2>
          {info && <p className="c c2">{info}</p>}
        </div>
      </div>
      {row.isWholesaleOnly && <p className={`c c2 ${styles.wholesaleNote}`}>{t('priceList.wholesaleNote')}</p>}
      <div className={styles.controls}>
        {!row.isWholesaleOnly && (
          <div className={styles.price} data-inactive={!draft.active || undefined} data-invalid={invalid || undefined}>
            <input type="text" inputMode="decimal" value={draft.price} disabled={!draft.active || busy}
              data-price-input="true"
              data-testid={`price-list-price-${row.offerId}`} aria-label={t('priceList.priceLabel', { title: row.title })}
              aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onEnterNext(event.currentTarget);
                }
              }}
              onChange={(event) => onChange({ ...draft, price: event.target.value })} />
            <span className="c c2">₸ / {unit}</span>
          </div>
        )}
        <button type="button" role="switch" aria-checked={draft.active} className={styles.toggle}
          data-testid={`price-list-toggle-${row.offerId}`} aria-label={t('priceList.toggleLabel', { title: row.title })}
          disabled={busy} onClick={() => onChange({ ...draft, active: !draft.active })}>
          <span className={styles.track} aria-hidden="true" />
          {t(draft.active ? 'priceList.statusOn' : 'priceList.statusOff')}
        </button>
      </div>
      <div className={styles.rowStatus}>
        {changed ? (
          <>
            <span className={styles.changedBadge} data-testid={`price-list-changed-${row.offerId}`}>{changedText}</span>
            <button type="button" className={styles.rowReset} disabled={busy} onClick={onReset}
              aria-label={`${t('search.reset')}: ${row.title}`}>
              {t('search.reset')}
            </button>
          </>
        ) : (
          <span className={styles.unchangedText}>{t('duplicates.same')}</span>
        )}
      </div>
      {invalid && <p className={`c dn ${styles.rowFeedback}`} role="alert" id={errorId}>{t('priceList.invalidPrice')}</p>}
      {row.initialActive && !draft.active && <p className={`c c2 ${styles.rowFeedback}`}>{t('priceList.mutedWhenOff')}</p>}
    </article>
  );
}
