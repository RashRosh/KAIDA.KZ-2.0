'use client';

import { useEffect, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { photoUrl } from '../../../modules/media/contracts/photo.contract';
import { actualityText } from '../../_components/actuality-text';
import { formatAmount } from '../../_components/format-amount';
import { Bar, Phone, Thumb, Toast, TOAST_MS } from '../_kaida/ui';
import { WholesaleLine } from '../../(buyer)/_ui/WholesaleLine';
import { pluralKey, type SellerCard } from './card-model';
import { PushToggle } from './PushToggle';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';

// offer-actuality (S01 task block, S15 plaque, S16 «Актуальность», S17 «Архив»): the Seller confirms that cards are
// still true; one request confirms one or many cards and applies at once (no review page).

export function useReconfirm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function confirm(cardIds: string[]): Promise<boolean> {
    if (busy || cardIds.length === 0) return false;
    setBusy(true);
    setError(false);
    try {
      const response = await fetch('/api/seller/actuality/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardIds }),
      });
      if (!response.ok) throw new Error('reconfirm');
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { confirm, busy, error };
}

// The buyer's badge on the card photo (S15: «the same plaque the buyer sees»); none once hidden from buyers.
export function FreshPlaque({ card }: { card: SellerCard }) {
  const { t } = useSellerI18n();
  const actuality = card.actuality;
  if (!actuality || actuality.days > 6 || actuality.stage === 'hidden' || actuality.stage === 'archived') return null;
  return <span className={`fresh fr${actuality.days}`}>{actualityText(actuality.days, t)}</span>;
}

export function daysLabel(days: number, t: ReturnType<typeof useSellerI18n>['t']) {
  return t(pluralKey('actuality.days', days), { count: days });
}

// S01: the task, not a status — shown while some card has waited a day or more. actuality-words: a primary counted button
// «Всё актуально · N» confirms every due card that buyers still see (one tap); «Проверить» opens the review list.
export function ActualityTask({ due, oneTap, busy, error, onCheck, onConfirmAll }: {
  due: SellerCard[];
  oneTap: SellerCard[];
  busy: boolean;
  error: boolean;
  onCheck: () => void;
  onConfirmAll: () => void;
}) {
  const { t } = useSellerI18n();
  if (due.length === 0) return null;
  const hidden = due.filter((card) => card.actuality?.stage === 'hidden').length;
  return (
    <div className={`${frame.notice} ${frame.task}`} data-testid="actuality-task">
      <div>
        <SellerIcon name="clock" />
        <div className={frame.taskText}>
          <b>{t('actuality.taskTitle')}</b>
          <p className="c c2" data-testid="actuality-count">
            {t(pluralKey('actuality.taskCount', due.length), { count: due.length })}
            {hidden > 0 ? ` · ${t(pluralKey('actuality.taskHidden', hidden), { count: hidden })}` : ''}
          </p>
          <PushToggle variant="task" />
        </div>
      </div>
      {oneTap.length > 0 && (
        <button type="button" className="btn btn-p lg w" disabled={busy} onClick={onConfirmAll} data-testid="actuality-all">
          <SellerIcon name="checkCircle" size={20} />{t('actuality.allGoodCount', { count: oneTap.length })}
        </button>
      )}
      {error && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>{t('actuality.confirmError')}</p>
        </div>
      )}
      <button type="button" className="btn btn-o w" onClick={onCheck} data-testid="actuality-check">{t('actuality.check')}</button>
    </div>
  );
}

function priceText(card: SellerCard, t: ReturnType<typeof useSellerI18n>['t']) {
  const lead = card.lead;
  const amount = card.commonPrice ?? card.lowestPrice;
  if (amount) return `${formatAmount(amount)} ₸${lead.price?.unit ? ` / ${lead.price.unit}` : ''}`;
  if (lead.wholesale) {
    return `${formatAmount(lead.wholesale.amount)} ₸${lead.wholesale.unit ? ` / ${lead.wholesale.unit}` : ''} ${t('offer.wholesaleTag')}`;
  }
  return '';
}

// S16 · Actuality · Default: every due card with its age; «Всё актуально» confirms them all.
export function ActualityScreen({ due, oneTap, bulk, externalNotice, onClose, onConfirmAll, onRefresh, go }: {
  due: SellerCard[];
  oneTap: SellerCard[];
  bulk: { busy: boolean; error: boolean };
  externalNotice?: string | null;
  onClose: () => void;
  onConfirmAll: () => Promise<void>;
  onRefresh: () => void;
  go: (query: string) => void;
}) {
  const { t } = useSellerI18n();
  // Row by row (Q10): one tap confirms one card — also a card already hidden from buyers.
  const { confirm, busy: rowBusy, error: rowError } = useReconfirm();
  const [rowDone, setRowDone] = useState(false);
  useEffect(() => {
    if (!rowDone) return;
    const timer = window.setTimeout(() => setRowDone(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [rowDone]);
  const busy = bulk.busy || rowBusy;
  const error = bulk.error || rowError;
  const steps: [string, string, string, string][] = [
    ['0', 'var(--success-soft)', 'var(--success)', 'actuality.how0'],
    ['2', 'var(--warning-soft)', 'var(--warning)', 'actuality.how2'],
    ['7', 'var(--danger-soft)', 'var(--danger)', 'actuality.how7'],
    ['14', 'var(--sunken)', 'var(--ink2)', 'actuality.how14'],
  ];
  return (
    <Phone>
      <Bar title={t('actuality.listTitle', { count: due.length })} onBack={onClose} />
      <main className={`body ${frame.list}`}>
        {due.length === 0 ? (
          <div className={frame.empty}>
            <span style={{ color: 'var(--success)' }}><SellerIcon name="checkCircle" size={48} /></span>
            <h2>{t('actuality.allGood')}</h2>
            <p>{t('actuality.empty')}</p>
          </div>
        ) : (
          <div className={frame.notice} role="status"><SellerIcon name="clock" /><p>{t('actuality.listHint')}</p></div>
        )}
        {due.some((card) => card.actuality?.stage === 'hidden') && (
          <div className={`${frame.notice} ${frame.noticeWarn}`}><SellerIcon name="eyeOff" /><p>{t('actuality.hiddenNotice')}</p></div>
        )}
        {due.map((card) => {
          const actuality = card.actuality!;
          const hidden = actuality.stage === 'hidden';
          const age = hidden ? t('actuality.hiddenShort', { days: daysLabel(actuality.days, t) }) : actualityText(actuality.days, t);
          const name = `${card.lead.product.name}${card.lead.packLabel ? ` · ${card.lead.packLabel}` : ''}`;
          const bothPrices = card.lead.price !== null && card.lead.wholesale !== null;
          return (
            <div key={card.cardId} className={`${frame.card}${hidden ? ` ${frame.cardMuted}` : ''}`} data-testid={`actuality-row-${card.cardId}`}>
              <div className={frame.row} style={{ cursor: 'default' }}>
                <Thumb photoUrl={card.lead.photos?.[0] ? photoUrl(card.lead.photos[0].id, 'thumb') : null} size={64} radius={6} />
                <div className={frame.info}>
                  <div className={frame.title}>{name}</div>
                  <div className={frame.price}>{priceText(card, t)}</div>
                  <p className={frame.cap}>{card.offers.map((offer) => offer.location.name).join(', ')}</p>
                  {card.lead.wholesale && card.lead.price && (
                    <WholesaleLine offer={{ wholesale: { amount: card.lead.wholesale.amount, currency: 'KZT', batch: card.lead.wholesale.batch }, price: card.lead.price, ...(card.lead.packLabel ? { pack: card.lead.packLabel } : {}) }} />
                  )}
                </div>
              </div>
              <span className={`${frame.state}${hidden ? ` ${frame.stateWarn}` : ''}`}><SellerIcon name={hidden ? 'eyeOff' : 'clock'} />{age}</span>
              <div className={frame.acts}>
                <button type="button" className="btn btn-o sm" disabled={busy} aria-label={t(bothPrices ? 'actuality.confirmItemBoth' : 'actuality.confirmItem', { name })} data-testid={`actuality-confirm-${card.cardId}`}
                  onClick={async () => { if (await confirm([card.cardId])) { setRowDone(true); onRefresh(); } }}>
                  <SellerIcon name="check" size={20} />{t(bothPrices ? 'actuality.confirmBoth' : 'actuality.confirm')}
                </button>
                <button type="button" className="btn btn-o sm" aria-label={t('actuality.editItem', { name })} onClick={() => go(`edit=${card.cardId}&back=${encodeURIComponent('/seller?actuality=1')}`)}>
                  {t('offerManage.edit')}
                </button>
              </div>
            </div>
          );
        })}
        <div className="card p16" style={{ gap: 10, marginTop: 4 }}>
          <h2 className="ov">{t('actuality.how')}</h2>
          {steps.map(([n, background, color, key]) => (
            <div key={n} className="step">
              {/* The 24 px circle is centred on the first 18 px text line, not on its top edge. */}
              <span className="n" style={{ background, color, marginTop: -3 }}>{n}</span>
              <p className="c c2"><b style={{ color: 'var(--ink)' }}>{t(key as 'actuality.how0')}</b> {t(`${key}Text` as 'actuality.how0Text')}</p>
            </div>
          ))}
        </div>
        {error && (
          <div className={`${frame.notice} ${frame.noticeErr}`} role="alert"><SellerIcon name="alert" /><p>{t('actuality.confirmError')}</p></div>
        )}
      </main>
      {oneTap.length > 0 && (
        <div className="foot">
          <button type="button" className="btn btn-p lg w" disabled={busy} onClick={() => void onConfirmAll()} data-testid="actuality-all">
            <SellerIcon name="checkCircle" size={20} />{t('actuality.allGoodCount', { count: oneTap.length })}
          </button>
        </div>
      )}
      {rowDone ? <Toast>{t('actuality.confirmed')}</Toast> : externalNotice ? <Toast>{externalNotice}</Toast> : null}
    </Phone>
  );
}

// S17 · Archive · List: cards unconfirmed for 14 days; opening one leads to its card screen, where «Подтвердить
// актуальность» returns it unchanged and «Изменить» opens the editor. Nothing is deleted automatically.
export function ArchiveScreen({ cards, onClose, go }: { cards: SellerCard[]; onClose: () => void; go: (query: string) => void }) {
  const { locale, t } = useSellerI18n();
  const format = new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-KZ', { day: 'numeric', month: 'long' });
  return (
    <Phone>
      <Bar title={t('archive.title', { count: cards.length })} onBack={onClose} />
      <main className={`body ${frame.list}`}>
        {cards.length === 0 ? (
          <div className={frame.empty}><h2>{t('archive.empty')}</h2></div>
        ) : (
          <div className={frame.notice} role="status"><SellerIcon name="clock" /><p>{t('archive.hint')}</p></div>
        )}
        {cards.map((card) => (
          <button key={card.cardId} type="button" className={frame.archiveRow} onClick={() => go(`card=${card.cardId}`)} data-testid={`archive-row-${card.cardId}`}>
            <Thumb photoUrl={card.lead.photos?.[0] ? photoUrl(card.lead.photos[0].id, 'thumb') : null} size={56} radius={6} />
            <div className={frame.info}>
              <div className={frame.label}>{card.lead.product.name}{card.lead.packLabel ? ` · ${card.lead.packLabel}` : ''}</div>
              <p className={frame.cap}>{t('archive.since', { date: format.format(new Date(card.actuality!.lastConfirmedAt)) })}</p>
            </div>
            <SellerIcon name="right" />
          </button>
        ))}
      </main>
    </Phone>
  );
}
