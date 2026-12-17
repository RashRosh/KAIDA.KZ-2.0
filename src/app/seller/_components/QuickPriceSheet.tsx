import { useEffect, useId, useRef, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { SellerOfferView } from '../../../modules/offers/contracts/seller-offer.contract';
import { formatAmount } from '../../_components/format-amount';
import { applyQuickPrice, validateQuickPrice } from '../_kaida/quick-price-toggle';
import frame from '../_kaida/seller-screen.module.css';
import { Sheet } from '../_kaida/ui';
import type { SellerCard } from './card-model';

type QuickPriceSheetProps = {
  card: SellerCard;
  offer: SellerOfferView;
  multiPoint: boolean;
  commonPrice?: string | null;
  onClose: () => void;
  onSuccess: (oldAmount: string, newAmount: string) => Promise<void>;
  onRefresh: () => Promise<boolean>;
  onOpenFullEditor: () => void;
};

export function QuickPriceSheet({ card, offer, multiPoint, commonPrice, onClose, onSuccess, onRefresh, onOpenFullEditor }: QuickPriceSheetProps) {
  const { t } = useSellerI18n();
  const id = useId();
  const [raw, setRaw] = useState('');
  const [pending, setPending] = useState<'save' | 'refresh' | null>(null);
  const pendingRef = useRef(false);
  const [error, setError] = useState<'conflict' | 'wholesale' | 'removed' | 'error' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refreshRef = useRef<HTMLButtonElement>(null);
  const fullEditorRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending || !error) return;
    if (error === 'conflict' || error === 'removed') refreshRef.current?.focus();
    else if (error === 'wholesale') fullEditorRef.current?.focus();
    else inputRef.current?.focus();
  }, [error, pending]);
  const price = offer.price;
  if (!price) return null;

  const validation = validateQuickPrice(raw, price.amount);
  const invalid = !validation.ok && validation.reason === 'invalid';
  const hint = !validation.ok && (invalid ? t('quickPrice.invalidPrice') : validation.reason === 'unchanged' ? t('quickPrice.samePrice') : null);
  const requiresRefresh = error === 'conflict' || error === 'removed';
  const blocked = pending !== null || requiresRefresh || error === 'wholesale';
  const title = `${card.lead.product.name}${card.lead.packLabel ? ` · ${card.lead.packLabel}` : ''}`;
  const suffix = `₸${price.unit ? ` / ${price.unit}` : ''}`;
  const confirmLabel = pending === 'save' ? t('quickPrice.saving') : validation.ok
    ? t('quickPrice.confirm', { old: formatAmount(price.amount), new: formatAmount(validation.normalized) })
    : t('quickPrice.confirmEmpty');

  async function save(amount: string | null, displayedAmount: string) {
    if (pendingRef.current || blocked || !price) return;
    pendingRef.current = true;
    setPending('save');
    setError(null);
    try {
      const result = await applyQuickPrice(offer, amount);
      if (result.ok) await onSuccess(price.amount, displayedAmount);
      else setError(result.reason);
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  }

  async function refresh() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending('refresh');
    try {
      if (await onRefresh()) {
        setError(null);
        inputRef.current?.focus();
      }
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  }

  return (
    <Sheet title={t('quickPrice.title')} closeLabel={t('showcase.closeNotice')} onClose={() => { if (!pendingRef.current) onClose(); }} describedBy={`${id}-scope`}>
      <form className={frame.quickSheet} aria-busy={pending !== null} onSubmit={(event) => {
        event.preventDefault();
        if (validation.ok) void save(validation.normalized, validation.normalized);
      }}>
        <div className={frame.quickMeta}>
          <strong>{title}</strong>
          <p id={`${id}-scope`}>{multiPoint ? t('quickPrice.pointScope', { point: offer.location.name }) : offer.location.name}</p>
          <p>{t('quickPrice.current', { price: `${formatAmount(price.amount)} ${suffix}` })}</p>
        </div>
        <label htmlFor={`${id}-price`}>{t('quickPrice.inputLabel')}</label>
        <div className={frame.quickInputRow}>
          <input ref={inputRef} id={`${id}-price`} className={invalid ? 'inp er' : 'inp'} data-testid="quick-price-input" data-autofocus
            inputMode="decimal" value={raw} readOnly={pending !== null} aria-invalid={invalid}
            aria-describedby={`${id}-suffix${hint ? ` ${id}-hint` : ''}`}
            onChange={(event) => {
              setRaw(event.target.value);
              if (error === 'error') setError(null);
            }} />
          <span id={`${id}-suffix`}>{suffix}</span>
        </div>
        <div aria-live="polite">{hint && <p className={invalid ? frame.quickError : frame.quickMeta} id={`${id}-hint`}>{hint}</p>}</div>
        {error && (
          <div className={frame.quickMeta}>
            <p className={frame.quickError} role="alert">{t(error === 'conflict' ? 'quickPrice.conflictError' : error === 'wholesale' ? 'quickPrice.wholesaleError' : 'quickPrice.genericError')}</p>
            {requiresRefresh && <button ref={refreshRef} type="button" className="act" disabled={pending !== null} onClick={() => void refresh()}>{t('quickPrice.conflictRefresh')}</button>}
          </div>
        )}
        <button type="submit" className="btn btn-p lg w" data-testid="quick-price-confirm" disabled={!validation.ok || blocked}>{confirmLabel}</button>
        {multiPoint && offer.priceOwn && commonPrice && (
          <button type="button" className="btn btn-o w" disabled={blocked} onClick={() => void save(null, commonPrice)}>
            {t('quickPrice.resetCommon', { price: `${formatAmount(commonPrice)} ₸` })}
          </button>
        )}
        <button ref={fullEditorRef} type="button" className="act" disabled={pending !== null} onClick={onOpenFullEditor}>
          {t(multiPoint && error !== 'wholesale' ? 'quickPrice.editAll' : 'quickPrice.openFull')}
        </button>
      </form>
    </Sheet>
  );
}
