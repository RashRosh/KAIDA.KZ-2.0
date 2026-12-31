'use client';

import { useEffect, useState } from 'react';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import frame from '../_kaida/seller-screen.module.css';
import desktop from './seller-desktop.module.css';
import { OTHER_MARKET, type MarketDirectoryOption, type MarketDraft } from './market-draft';

// B-MARKET-TEXT §3.3: the optional «Расположение на рынке» block of a market or pavilion point. The directory belongs to
// KAIDA (the Seller only chooses); «Другой рынок» keeps a name on this point only. Nothing here asks for a scheme, a photo
// or an inside-the-market pin.

export function useMarketDirectory(enabled: boolean) {
  const [state, setState] = useState<{ markets: MarketDirectoryOption[]; failed: boolean; loaded: boolean }>({ markets: [], failed: false, loaded: false });
  useEffect(() => {
    if (!enabled || state.loaded) return;
    let alive = true;
    void (async () => {
      try {
        const response = await fetch('/api/markets');
        if (!response.ok) throw new Error('markets');
        const data = await response.json() as { markets: MarketDirectoryOption[] };
        if (alive) setState({ markets: data.markets, failed: false, loaded: true });
      } catch {
        if (alive) setState({ markets: [], failed: true, loaded: true });
      }
    })();
    return () => { alive = false; };
  }, [enabled, state.loaded]);
  return state;
}

type Props = {
  idPrefix: string;
  value: MarketDraft;
  onChange: (next: MarketDraft) => void;
  markets: MarketDirectoryOption[];
  failed: boolean;
  disabled?: boolean;
  // a directory market was chosen: the form may fill an empty address with its address hint
  onMarketChosen?: (market: MarketDirectoryOption) => void;
};

export function MarketLocationFields({ idPrefix, value, onChange, markets, failed, disabled, onMarketChosen }: Props) {
  const { t, locale } = useSellerI18n();
  const set = (patch: Partial<MarketDraft>) => onChange({ ...value, ...patch });
  // a saved directory market that is no longer listed still shows as chosen until the Seller changes it
  const known = value.choice === '' || value.choice === OTHER_MARKET || markets.some((market) => market.id === value.choice);
  return (
    <fieldset className={frame.pointFormFieldset} aria-describedby={`${idPrefix}-market-hint`} data-testid="market-location-fields">
      <legend id={`${idPrefix}-market-title`} className="ts" style={{ color: 'var(--ink)', padding: 0, marginBottom: 4 }}>
        {t('points.market.title')} <span className="req">· {t('points.market.optional')}</span>
      </legend>
      <span id={`${idPrefix}-market-hint`} className="hint">{t('points.market.hint')}</span>
      <div className={desktop.marketSelectGrid}>
        <div className="fld">
          <label htmlFor={`${idPrefix}-market`}>{t('points.market.market')}</label>
          <select id={`${idPrefix}-market`} className="inp" value={value.choice} disabled={disabled} data-testid="market-select"
            onChange={(event) => {
              const choice = event.target.value;
              set({ choice });
              const chosen = markets.find((market) => market.id === choice);
              if (chosen) onMarketChosen?.(chosen);
            }}>
            <option value="">{t('points.market.none')}</option>
            {markets.map((market) => <option key={market.id} value={market.id}>{locale === 'kk' ? market.nameKk : market.nameRu}</option>)}
            {!known && <option value={value.choice}>{t('points.market.market')}</option>}
            <option value={OTHER_MARKET}>{t('points.market.other')}</option>
          </select>
          {failed && <span className="hint" role="status">{t('points.market.loadError')}</span>}
        </div>
        {value.choice === OTHER_MARKET && (
          <div className="fld">
            <label htmlFor={`${idPrefix}-market-custom`}>{t('points.market.customName')}</label>
            <input id={`${idPrefix}-market-custom`} className="inp" value={value.customName} maxLength={120} autoComplete="off" disabled={disabled}
              onChange={(event) => set({ customName: event.target.value })} />
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
        <span className={frame.cap}>{t('points.market.detailsLabel')}</span>
        <div className={desktop.marketDetailsGrid}>
          <div className="fld">
            <label htmlFor={`${idPrefix}-market-pavilion`}>{t('points.market.pavilion')}</label>
            <input id={`${idPrefix}-market-pavilion`} className="inp" value={value.pavilion} maxLength={60} autoComplete="off" disabled={disabled}
              placeholder={t('points.market.pavilionPlaceholder')} onChange={(event) => set({ pavilion: event.target.value })} />
          </div>
          <div className="fld">
            <label htmlFor={`${idPrefix}-market-row`}>{t('points.market.row')}</label>
            <input id={`${idPrefix}-market-row`} className="inp" value={value.row} maxLength={40} autoComplete="off" disabled={disabled}
              onChange={(event) => set({ row: event.target.value })} />
          </div>
          <div className="fld">
            <label htmlFor={`${idPrefix}-market-stall`}>{t('points.market.stall')}</label>
            <input id={`${idPrefix}-market-stall`} className="inp" value={value.stall} maxLength={40} autoComplete="off" disabled={disabled}
              onChange={(event) => set({ stall: event.target.value })} />
          </div>
          <div className="fld">
            <label htmlFor={`${idPrefix}-market-landmark`}>{t('points.market.landmark')}</label>
            <input id={`${idPrefix}-market-landmark`} className="inp" value={value.landmark} maxLength={200} autoComplete="off" disabled={disabled}
              placeholder={t('points.market.landmarkPlaceholder')} onChange={(event) => set({ landmark: event.target.value })} />
          </div>
        </div>
      </div>
    </fieldset>
  );
}
