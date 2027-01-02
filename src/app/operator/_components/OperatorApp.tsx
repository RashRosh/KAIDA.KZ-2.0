'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import type { AdminRole } from '@/modules/admin/contracts/admin-rbac.contract';
import { adminText } from '@/modules/admin/i18n/admin-i18n';
import { toggleAdminTestMode } from '../../_components/test-mode-client';
import {
  getTestModeAuthStatus,
  getTestModeGeneration,
  isTestModeAuthorized,
  markTestModeAuthorized,
  subscribeTestModeInvalidation,
} from '../../_components/test-mode-guard';
import { ReportsLink } from './ReportsLink';
import { CatalogSection } from './OperatorCatalog';
import styles from './operator-catalog.module.css';
import { formatAmount } from '../../_components/format-amount';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { Bar, Ic, LoadError, Phone, Radio, SkeletonRows, Thumb, Toast, TOAST_MS } from '../../seller/_kaida/ui';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import {
  REMOVAL_REASONS,
  type OperatorCardView,
  type OperatorFeedPage,
  type OperatorFeedRow,
  type OperatorFeedTab,
  type OperatorRemovalView,
  type RemovalReason,
} from '../../../modules/moderation/contracts/moderation.contract';

// operator-post-check · AI-M06: the post-check feed, the operator card screen (no frame in the mockup, built from its
// classes) and the removal reason. Russian only (contract §3).

const REASON_LABELS: Record<RemovalReason, string> = {
  prohibited_item: 'Товар нельзя размещать',
  photo_mismatch: 'Фото не соответствует товару',
  contacts_or_ads: 'Контакты или реклама',
  other: 'Другое',
};

const KIND_LABELS: Record<OperatorFeedRow['kind'], string> = { new: 'новая', changed: 'изменена', republished: 'снова после снятия' };

export function formatAffectedPoints(count: number): string {
  const safe = Math.max(1, Math.trunc(count));
  const mod100 = safe % 100;
  const mod10 = safe % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${safe} точек`;
  if (mod10 === 1) return `${safe} точка`;
  if (mod10 >= 2 && mod10 <= 4) return `${safe} точки`;
  return `${safe} точек`;
}

export function formatMarkSeenScope(loadedCount: number, totalNewCount: number, hasMore: boolean): {
  buttonLabel: string;
  scopeHint: string;
} {
  const loaded = Math.max(0, loadedCount);
  const total = Math.max(loaded, totalNewCount);
  if (hasMore || loaded < total) {
    return {
      buttonLabel: `Отметить просмотренными (${loaded} из ${total} на экране, всего ${total})`,
      scopeHint: `Загружено ${loaded} из ${total} новых карточек. Отметка закроет все ${total} записей до верхней показанной (включая ещё не загруженные страницы).`,
    };
  }
  return {
    buttonLabel: `Отметить просмотренными (${loaded} из ${total})`,
    scopeHint: `Загружена текущая страница целиком: ${loaded} из ${total} новых карточек.`,
  };
}

export function formatRemovalSellerPreview(reason: RemovalReason, comment: string, pointsCount: number): {
  sellerStatus: string;
  scopeLine: string;
  commentLine: string | null;
} {
  const trimmed = comment.trim();
  const pointsLabel = formatAffectedPoints(pointsCount);
  return {
    sellerStatus: `Снято оператором · ${REASON_LABELS[reason]}`,
    scopeLine: `Затронуто точек: ${pointsLabel}. Карточка сразу пропадёт у покупателей во всех этих точках.`,
    commentLine: trimmed ? `Комментарий продавцу: ${trimmed}` : null,
  };
}

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  return new Intl.DateTimeFormat('ru-KZ', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

function priceText(price: { amount: string; unit: string; wholesaleOnly?: boolean } | null) {
  return price ? `${formatAmount(price.amount)} ₸${price.unit ? ` / ${price.unit}` : ''}${price.wholesaleOnly ? ' ОПТ' : ''}` : '';
}

async function send(url: string, init: RequestInit): Promise<OperatorCardView> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
  const result = await response.json().catch(() => null) as { card?: OperatorCardView } | null;
  if (!response.ok || !result?.card) throw new Error('operator action');
  return result.card;
}

type View =
  | { kind: 'feed' }
  | { kind: 'card'; cardId: string }
  | { kind: 'remove'; cardId: string; title: string; coverPhotoId: string | null; pointsCount: number };

export function OperatorApp({
  reporting = false,
  initialCardId = null,
  adminRole = 'superuser',
  initialTestModeActive = false,
}: {
  reporting?: boolean;
  initialCardId?: string | null;
  adminRole?: AdminRole;
  initialTestModeActive?: boolean;
}) {
  const { locale } = useI18n();
  const [tab, setTab] = useState<OperatorFeedTab>('new');
  const [page, setPage] = useState<OperatorFeedPage | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>(initialCardId ? { kind: 'card', cardId: initialCardId } : { kind: 'feed' });
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [testModeActive, setTestModeActive] = useState(initialTestModeActive);
  const [actionError, setActionError] = useState(false);
  const newest = useRef<string | null>(null);
  // A catalog decision on the card screen changes the «Вне каталога» queue and count: reload the feed on return.
  const catalogChanged = useRef(false);
  const feedAbortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const feedGenRef = useRef(0);
  const testModeActiveRef = useRef(initialTestModeActive);

  useEffect(() => {
    testModeActiveRef.current = testModeActive;
  }, [testModeActive]);

  useEffect(() => {
    if (initialTestModeActive && getTestModeGeneration() === 0 && getTestModeAuthStatus() === 'unknown') {
      markTestModeAuthorized();
    }
    const offGuard = subscribeTestModeInvalidation((reason) => {
      feedGenRef.current += 1;
      feedAbortRef.current?.abort();
      feedAbortRef.current = null;
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
      if (testModeActiveRef.current || reason === 'revoked' || reason === 'exit' || reason === 'revalidation_failed') {
        setPage(null);
        setView({ kind: 'feed' });
        setState('error');
      }
    });
    return () => {
      offGuard();
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, [initialTestModeActive]);

  useEffect(() => {
    let cancelled = false;
    feedAbortRef.current?.abort();
    const controller = new AbortController();
    feedAbortRef.current = controller;
    const gen = ++feedGenRef.current;
    const authGen = getTestModeGeneration();
    (async () => {
      setState('loading');
      try {
        const response = await fetch(`/api/operator/feed?tab=${tab}&offset=0`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled || controller.signal.aborted || gen !== feedGenRef.current || authGen !== getTestModeGeneration()) {
          return;
        }
        if (!response.ok) throw new Error('feed');
        const data = await response.json() as OperatorFeedPage;
        if (cancelled || controller.signal.aborted || gen !== feedGenRef.current || authGen !== getTestModeGeneration()) {
          return;
        }
        if (data.rows.some((row) => row.isTestCard) && !isTestModeAuthorized()) {
          setPage(null);
          setState('error');
          return;
        }
        setPage(data);
        setState('ready');
      } catch {
        if (!cancelled && !controller.signal.aborted && gen === feedGenRef.current && authGen === getTestModeGeneration()) {
          setState('error');
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [tab, attempt]);

  useEffect(() => {
    const first = page?.rows[0]?.at ?? null;
    if (first && (!newest.current || first > newest.current)) newest.current = first;
  }, [page]);

  // Leaving the feed marks what was shown as seen.
  useEffect(() => {
    function onHide() {
      if (newest.current) navigator.sendBeacon('/api/operator/feed/seen', JSON.stringify({ until: newest.current }));
    }
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadMore = useCallback(async () => {
    if (!page) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const gen = feedGenRef.current;
    const authGen = getTestModeGeneration();
    setBusy('more');
    try {
      const response = await fetch(`/api/operator/feed?tab=${tab}&offset=${page.rows.length}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted || gen !== feedGenRef.current || authGen !== getTestModeGeneration()) return;
      if (!response.ok) throw new Error('feed');
      const data = await response.json() as OperatorFeedPage;
      if (controller.signal.aborted || gen !== feedGenRef.current || authGen !== getTestModeGeneration()) return;
      if (data.rows.some((row) => row.isTestCard) && !isTestModeAuthorized()) {
        setPage(null);
        setState('error');
        return;
      }
      setPage({ ...data, rows: [...page.rows, ...data.rows] });
    } catch {
      if (!controller.signal.aborted && gen === feedGenRef.current && authGen === getTestModeGeneration()) {
        setActionError(true);
      }
    } finally {
      if (gen === feedGenRef.current) setBusy(null);
    }
  }, [page, tab]);

  async function markAllSeen() {
    const until = newest.current ?? new Date().toISOString();
    setBusy('seen');
    try {
      const response = await fetch('/api/operator/feed/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ until }) });
      if (!response.ok) throw new Error('seen');
      setAttempt((value) => value + 1);
    } catch {
      setActionError(true);
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleTestMode() {
    setBusy('test-mode');
    setActionError(false);
    try {
      const nextEnabled = !testModeActive;
      const result = await toggleAdminTestMode(nextEnabled);
      if (!result.ok) {
        setActionError(true);
        return;
      }
      setTestModeActive(result.testModeActive);
      window.location.reload();
    } catch {
      setActionError(true);
    } finally {
      setBusy(null);
    }
  }

  function applyCard(card: OperatorCardView) {
    setPage((current) => current && ({
      ...current,
      rows: current.rows.map((row) => row.cardId === card.cardId ? {
        ...row, removal: card.removal,
        inCatalog: card.inCatalog, productId: card.productId, productName: card.productName, catalogDismissed: card.catalogDismissed,
      } : row),
    }));
  }

  async function restore(cardId: string) {
    setBusy(cardId);
    setActionError(false);
    try {
      applyCard(await send(`/api/operator/cards/${cardId}/removal`, { method: 'DELETE' }));
      setToast('Карточка снова на витрине');
    } catch {
      setActionError(true);
    } finally {
      setBusy(null);
    }
  }

  async function remove(cardId: string, reason: RemovalReason, comment: string) {
    setBusy(cardId);
    setActionError(false);
    try {
      applyCard(await send(`/api/operator/cards/${cardId}/removal`, { method: 'POST', body: JSON.stringify({ reason, comment }) }));
      setView({ kind: 'feed' });
      setToast('Карточка снята с витрины');
    } catch {
      setActionError(true);
    } finally {
      setBusy(null);
    }
  }

  if (view.kind === 'remove') {
    return (
      <RemoveScreen
        title={view.title}
        coverPhotoId={view.coverPhotoId}
        pointsCount={view.pointsCount}
        busy={busy === view.cardId}
        actionError={actionError}
        onCancel={() => { setActionError(false); setView({ kind: 'feed' }); }}
        onConfirm={(reason, comment) => void remove(view.cardId, reason, comment)}
      />
    );
  }

  const selectedCardId = view.kind === 'card' ? view.cardId : null;
  const seenScope = page ? formatMarkSeenScope(page.rows.length, page.newCount, page.hasMore) : null;

  return (
    <div className={styles.operatorShell}>
      <Phone>
        <Bar
          title={selectedCardId ? 'Карточка' : 'Опубликовано недавно'}
          onBack={selectedCardId ? () => {
            setActionError(false);
            setView({ kind: 'feed' });
            if (catalogChanged.current) {
              catalogChanged.current = false;
              setAttempt((value) => value + 1);
            }
          } : undefined}
        />
        <div className={styles.splitBody} data-testid="operator-split-layout">
          <main className={`${styles.feedPane}${selectedCardId ? ` ${styles.feedPaneHiddenMobile}` : ''}`}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {reporting && <div style={{ flex: 1, minWidth: 130 }}><ReportsLink /></div>}
              <Link className="btn btn-o w" style={{ flex: 1, minWidth: 130 }} href="/operator/pilot-access" data-testid="operator-pilot-access-link">
                Пилот · Доступ
              </Link>
              <Link className="btn btn-o w" style={{ flex: 1, minWidth: 130 }} href="/operator/access" data-testid="operator-access-link">
                <KaidaIcon name="shield" size={16} />
                <span>{adminText(locale, 'nav.access')} ({adminRole.toUpperCase()})</span>
              </Link>
              <button
                type="button"
                className={`btn ${testModeActive ? 'btn-do' : 'btn-o'} w`}
                style={{ flex: 1, minWidth: 130 }}
                disabled={busy === 'test-mode'}
                onClick={() => void handleToggleTestMode()}
                data-testid="operator-test-mode-toggle"
              >
                <KaidaIcon name={testModeActive ? 'eye' : 'eyeOff'} size={16} />
                <span>{adminText(locale, testModeActive ? 'access.disableTestMode' : 'access.enableTestMode')}</span>
              </button>
            </div>
            <div className="chips" role="group" aria-label="Какие карточки показать">
              <button type="button" className={`chip ${styles.wrap}${tab === 'new' ? ' on' : ''}`} aria-pressed={tab === 'new'} onClick={() => setTab('new')}>
                Новые с моего последнего просмотра{page ? ` · ${page.newCount}` : ''}
              </button>
              <button type="button" className={`chip ${styles.wrap}${tab === 'free_title' ? ' on' : ''}`} aria-pressed={tab === 'free_title'} onClick={() => setTab('free_title')}>
                Вне каталога{page ? ` · ${page.freeTitleCount}` : ''}
              </button>
              <button type="button" className={`chip ${styles.wrap}${tab === 'all' ? ' on' : ''}`} aria-pressed={tab === 'all'} onClick={() => setTab('all')}>Все</button>
            </div>
            {actionError && !selectedCardId && (
              <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}><p className="c" style={{ color: 'var(--ink)' }}>Не удалось выполнить действие. Повторите.</p></div>
            )}
            {state === 'loading' && <SkeletonRows />}
            {state === 'error' && <LoadError title="Не удалось загрузить ленту" onRetry={() => setAttempt((value) => value + 1)} />}
            {state === 'ready' && page && page.rows.length === 0 && (
              <p className="t c2" style={{ textAlign: 'center', marginTop: 24 }}>{tab === 'free_title' ? 'Карточек вне каталога нет' : 'Новых карточек нет'}</p>
            )}
            {state === 'ready' && page?.rows.map((row) => (
              <FeedRow
                key={row.eventId}
                row={row}
                selected={selectedCardId === row.cardId}
                busy={busy === row.cardId}
                onOpen={() => { setActionError(false); setView({ kind: 'card', cardId: row.cardId }); }}
                onRemove={() => {
                  setActionError(false);
                  setView({
                    kind: 'remove',
                    cardId: row.cardId,
                    title: row.title,
                    coverPhotoId: row.coverPhotoId,
                    pointsCount: 1 + row.morePoints,
                  });
                }}
                onRestore={() => void restore(row.cardId)}
              />
            ))}
            {state === 'ready' && page?.hasMore && (
              <button type="button" className="btn btn-o w" onClick={() => void loadMore()} disabled={busy === 'more'}>Показать ещё</button>
            )}
            {state === 'ready' && tab === 'new' && page && page.rows.length > 0 && seenScope && (
              <div className={styles.seenBox} data-testid="operator-mark-seen-box">
                <p id="operator-mark-seen-scope" className="c c2" style={{ margin: 0 }}>{seenScope.scopeHint}</p>
                <button
                  type="button"
                  className={`btn btn-g w ${styles.wrap}`}
                  aria-describedby="operator-mark-seen-scope"
                  data-testid="operator-mark-seen"
                  onClick={() => void markAllSeen()}
                  disabled={busy === 'seen'}
                >
                  {seenScope.buttonLabel}
                </button>
              </div>
            )}
          </main>

          <section
            className={`${styles.detailPane}${selectedCardId ? ` ${styles.detailPaneOpen}` : ''}`}
            aria-label="Детали карточки"
            data-testid="operator-detail-pane"
          >
            {selectedCardId ? (
              <OperatorCardPane
                cardId={selectedCardId}
                busy={busy === selectedCardId}
                actionError={actionError}
                onCatalogChange={(card) => { catalogChanged.current = true; applyCard(card); }}
                onRemove={(card) => setView({
                  kind: 'remove',
                  cardId: card.cardId,
                  title: card.title,
                  coverPhotoId: card.photoIds[0] ?? null,
                  pointsCount: card.points.length,
                })}
                onRestore={async (cardId) => { await restore(cardId); }}
                onToast={setToast}
              />
            ) : (
              <div className={styles.detailPlaceholder}>
                <p className="t c2">Выберите карточку из списка слева, чтобы проверить фото, каталог и точки.</p>
              </div>
            )}
          </section>
        </div>
        {toast && <Toast>{toast}</Toast>}
      </Phone>
    </div>
  );
}

function RemovedLine({ removal }: { removal: OperatorRemovalView }) {
  return (
    <>
      {/* A long reason wraps inside the card instead of running past its edge (the mockup badge never wraps). */}
      <span className="bd bd-err" style={{ alignSelf: 'flex-start', whiteSpace: 'normal', height: 'auto', minHeight: 24, padding: '4px 8px', maxWidth: '100%' }}>
        <KaidaIcon name="eyeOff" size={14} /><span>Снята · {REASON_LABELS[removal.reason]}</span>
      </span>
      <p className="c">Снял оператор · {ago(removal.removedAt)}</p>
    </>
  );
}

function FeedRow({ row, selected, busy, onOpen, onRemove, onRestore }: {
  row: OperatorFeedRow; selected: boolean; busy: boolean; onOpen: () => void; onRemove: () => void; onRestore: () => void;
}) {
  const title = `${row.title}${row.packLabel ? ` · ${row.packLabel}` : ''}`;
  return (
    <article
      className={`card${selected ? ` ${styles.selectedCard}` : ''}`}
      aria-labelledby={`op-${row.eventId}`}
      data-testid={`operator-row-${row.cardId}`}
      style={row.removal ? { border: '1.5px solid var(--danger)' } : undefined}
    >
      <button type="button" className="rowbtn" onClick={onOpen} aria-labelledby={`op-${row.eventId}`} aria-current={selected ? 'true' : undefined}>
        <Thumb photoUrl={row.coverPhotoId ? photoUrl(row.coverPhotoId, 'thumb') : null} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div className="ts" id={`op-${row.eventId}`}>{title}</div>
          <p className="c c2 num">{priceText(row.price)} · {row.pointName}{row.morePoints > 0 ? ` + ${row.morePoints} точ.` : ''}</p>
          <p className="c">Продавец {row.sellerPhone} · {ago(row.at)} · {KIND_LABELS[row.kind]}</p>
          {row.isTestCard && (
            <span className={`bd bd-warn ${styles.badge}`} data-testid={`operator-test-badge-${row.cardId}`}>
              <KaidaIcon name="alert" size={14} /><span>ТЕСТ</span>
            </span>
          )}
          {!row.inCatalog && !row.catalogDismissed && !row.isTestCard && (
            <span className={`bd bd-warn ${styles.badge}`}><KaidaIcon name="info" size={14} /><span>Вне каталога</span></span>
          )}
          {!row.inCatalog && row.catalogDismissed && <p className="c c2">Без каталога (проверено)</p>}
          {row.removal && <RemovedLine removal={row.removal} />}
        </div>
      </button>
      <div style={{ paddingLeft: 68 }}>
        {row.removal
          ? <button type="button" className="btn btn-o" onClick={onRestore} disabled={busy}>Вернуть на витрину</button>
          : <button type="button" className="btn btn-do" onClick={onRemove} disabled={busy}><KaidaIcon name="eyeOff" size={20} />Снять с витрины</button>}
      </div>
    </article>
  );
}

function OperatorCardPane({ cardId, busy, actionError, onCatalogChange, onRemove, onRestore, onToast }: {
  cardId: string; busy: boolean; actionError: boolean; onCatalogChange: (card: OperatorCardView) => void;
  onRemove: (card: OperatorCardView) => void; onRestore: (cardId: string) => Promise<void>;
  onToast: (text: string) => void;
}) {
  const [card, setCard] = useState<OperatorCardView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const cardAbortRef = useRef<AbortController | null>(null);
  const cardGenRef = useRef(0);

  useEffect(() => {
    return subscribeTestModeInvalidation((reason) => {
      cardGenRef.current += 1;
      cardAbortRef.current?.abort();
      cardAbortRef.current = null;
      if (reason === 'revoked' || reason === 'exit' || reason === 'revalidation_failed') {
        setCard(null);
        setState('error');
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    cardAbortRef.current?.abort();
    const controller = new AbortController();
    cardAbortRef.current = controller;
    const gen = ++cardGenRef.current;
    const authGen = getTestModeGeneration();
    (async () => {
      setState('loading');
      try {
        const response = await fetch(`/api/operator/cards/${cardId}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled || controller.signal.aborted || gen !== cardGenRef.current || authGen !== getTestModeGeneration()) {
          return;
        }
        if (!response.ok) throw new Error('card');
        const data = await response.json() as { card: OperatorCardView };
        if (cancelled || controller.signal.aborted || gen !== cardGenRef.current || authGen !== getTestModeGeneration()) {
          return;
        }
        if (data.card.isTestCard && !isTestModeAuthorized()) {
          setCard(null);
          setState('error');
          return;
        }
        setCard(data.card);
        setState('ready');
      } catch {
        if (!cancelled && !controller.signal.aborted && gen === cardGenRef.current && authGen === getTestModeGeneration()) {
          setState('error');
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cardId, attempt]);

  return (
    <>
      <div className={styles.detailScroll}>
        {state === 'loading' && <SkeletonRows rows={2} />}
        {state === 'error' && <LoadError title="Не удалось открыть карточку" onRetry={() => setAttempt((value) => value + 1)} />}
        {state === 'ready' && card && (
          <>
            {card.photoIds.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                {card.photoIds.map((id) => (
                  <div key={id} className="img" style={{ height: 150, borderRadius: 10 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- operator-only photo route */}
                    <img src={photoUrl(id, 'display')} alt="" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="img fb" style={{ height: 120, borderRadius: 10 }}><Ic name="logo" /></div>
            )}
            <h2 className="h3">{card.title}{card.packLabel ? ` · ${card.packLabel}` : ''}</h2>
            {card.removal && <RemovedLine removal={card.removal} />}
            {card.removal?.comment && <p className="c">Комментарий продавцу: {card.removal.comment}</p>}
            {card.sellerComment && <p className="t c2">{card.sellerComment}</p>}
            <p className="c">Продавец {card.sellerPhone}</p>
            {!card.isTestCard && (
              <CatalogSection card={card} onCard={(next) => { setCard(next); onCatalogChange(next); }} onToast={onToast} />
            )}
            <h3 className="ov">Точки · {card.points.length}</h3>
            {card.points.map((point) => (
              <div key={point.offerId} className="card" style={{ gap: 2 }}>
                <div className="ts">{point.name}</div>
                <p className="c">{point.addressText}</p>
                <p className="c num">{priceText(point.price)}{point.active ? '' : ' · выключено продавцом'}</p>
              </div>
            ))}
            {actionError && (
              <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}><p className="c" style={{ color: 'var(--ink)' }}>Не удалось выполнить действие. Повторите.</p></div>
            )}
          </>
        )}
      </div>
      {state === 'ready' && card && (
        <div className="foot">
          {card.removal
            ? <button type="button" className="btn btn-p lg w" disabled={busy} onClick={async () => { await onRestore(card.cardId); setAttempt((value) => value + 1); }}>Вернуть на витрину</button>
            : <button type="button" className="btn btn-d lg w" disabled={busy} onClick={() => onRemove(card)} data-testid="operator-detail-remove"><KaidaIcon name="eyeOff" size={20} />Снять с витрины</button>}
        </div>
      )}
    </>
  );
}

function RemoveScreen({ title, coverPhotoId, pointsCount, busy, actionError, onCancel, onConfirm }: {
  title: string; coverPhotoId: string | null; pointsCount: number; busy: boolean; actionError: boolean;
  onCancel: () => void; onConfirm: (reason: RemovalReason, comment: string) => void;
}) {
  const [reason, setReason] = useState<RemovalReason>('prohibited_item');
  const [comment, setComment] = useState('');
  const preview = formatRemovalSellerPreview(reason, comment, pointsCount);

  return (
    <Phone>
      <Bar title="Снять с витрины" onBack={onCancel} />
      <main className="body" style={{ gap: 16 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Thumb photoUrl={coverPhotoId ? photoUrl(coverPhotoId, 'thumb') : null} size={48} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="ts">{title}</div>
            <span className="c c2 num" data-testid="removal-points-count">Затронет точек: {formatAffectedPoints(pointsCount)}</span>
          </div>
        </div>
        <fieldset className="fld" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="fl">Причина снятия (увидит продавец)</legend>
          {REMOVAL_REASONS.map((code) => (
            <label key={code} className="li" style={{ minHeight: 48, cursor: 'pointer', position: 'relative' }}>
              <input className="cbx" type="radio" name="reason" value={code} checked={reason === code} onChange={() => setReason(code)} />
              <Radio on={reason === code} />
              <div className="mid"><div className="ts">{REASON_LABELS[code]}</div></div>
            </label>
          ))}
        </fieldset>
        <div className="fld">
          <label className="fl" htmlFor="removal-comment">Комментарий продавцу <span className="req">· необязательно</span></label>
          <textarea
            id="removal-comment"
            className="inp ta"
            rows={3}
            maxLength={300}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            aria-describedby="removal-comment-hint"
          />
          <p id="removal-comment-hint" className="hint">Этот текст увидит продавец рядом с причиной снятия.</p>
        </div>
        <div className="banner warn" style={{ padding: 12, borderRadius: 10, gap: 6 }} data-testid="removal-seller-preview">
          <p className="ts" style={{ margin: 0 }}>Что увидит продавец</p>
          <p className="c" style={{ margin: 0, color: 'var(--ink)' }}>{preview.sellerStatus}</p>
          {preview.commentLine && <p className="c c2" style={{ margin: 0 }}>{preview.commentLine}</p>}
          <p className="c c2" style={{ margin: 0 }}>{preview.scopeLine}</p>
        </div>
        {actionError && (
          <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}><p className="c" style={{ color: 'var(--ink)' }}>Не удалось снять карточку. Повторите.</p></div>
        )}
      </main>
      <div className="foot" style={{ flexDirection: 'row' }}>
        <button type="button" className="btn btn-o lg" style={{ flex: 1 }} onClick={onCancel} disabled={busy}>Отмена</button>
        <button type="button" className="btn btn-d lg" style={{ flex: 1 }} onClick={() => onConfirm(reason, comment)} disabled={busy}>
          <KaidaIcon name="eyeOff" size={20} />Снять с витрины
        </button>
      </div>
    </Phone>
  );
}
