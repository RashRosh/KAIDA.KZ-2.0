'use client';

import { useCallback, useEffect, useState } from 'react';
import type { TelegramContactCheck, TelegramContactLinkView, TelegramContactView } from '@/modules/sellers/telegram-contact/telegram-contact.contract';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import type { MessageKey } from '@/i18n/keys';
import { ErrorLine, Ic } from '../_kaida/ui';
import frame from '../_kaida/seller-screen.module.css';

const TELEGRAM_ICON = '/kaida/icons/24ad95a4b3664ef668a9dad80a7f425a.svg';
const POLL_MS = 3_000;

const checkNotice: Partial<Record<TelegramContactCheck, MessageKey>> = {
  not_found: 'pointDetails.telegramRelink',
  unavailable: 'pointDetails.telegramCheckFailed',
};

// seller-tg-contact §4.1–§4.4: the Seller's Telegram is linked once through the KAIDA bot (D-2 = A) and shown on this point
// only by the «Показывать мой Telegram» switch. The status never carries the Telegram id; the link is a single-use t.me
// URL to the bot.
export function TelegramContactBlock({ linked, onLinkedChange, disabled }: {
  linked: boolean;
  onLinkedChange: (linked: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useSellerI18n();
  const [contact, setContact] = useState<TelegramContactView | null>(null);
  const [link, setLink] = useState<TelegramContactLinkView | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  const read = useCallback(async (): Promise<TelegramContactView | null> => {
    const response = await fetch('/api/seller/telegram-contact', { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json() as { telegram: TelegramContactView }).telegram;
  }, []);

  // Opening the point settings reads the status; the server re-checks a username older than 24 h (D-3 = A).
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const loaded = await read();
        if (!alive) return;
        if (!loaded) {
          setError('pointDetails.telegramActionError');
          return;
        }
        setContact(loaded);
        setNotice(loaded.lastCheck ? checkNotice[loaded.lastCheck] ?? null : null);
      } catch {
        if (alive) setError('pointDetails.telegramActionError');
      }
    })();
    return () => { alive = false; };
  }, [read]);

  // While a link is open and the tab is visible, look every 3 s whether Start was pressed in the bot.
  useEffect(() => {
    if (!link || contact?.status !== 'none') return;
    const expiresAt = new Date(link.expiresAt).getTime();
    const timer = window.setInterval(() => {
      if (Date.now() >= expiresAt) {
        setLink(null);
        return;
      }
      if (document.visibilityState !== 'visible') return;
      void read().then((next) => {
        if (next?.status === 'linked') {
          setContact(next);
          setLink(null);
        }
      }).catch(() => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [link, contact?.status, read]);

  async function connect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/seller/telegram-contact/link', { method: 'POST' });
      if (!response.ok) {
        setError(response.status === 429 ? 'pointDetails.telegramTooOften' : response.status === 503 ? 'pointDetails.telegramUnavailable' : 'pointDetails.telegramActionError');
        return;
      }
      setLink((await response.json() as { link: TelegramContactLinkView }).link);
    } catch {
      setError('pointDetails.telegramActionError');
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/seller/telegram-contact/refresh', { method: 'POST' });
      if (!response.ok) {
        setError(response.status === 429 ? 'pointDetails.telegramTooOften' : response.status === 503 ? 'pointDetails.telegramCheckFailed' : 'pointDetails.telegramActionError');
        return;
      }
      const next = (await response.json() as { telegram: TelegramContactView }).telegram;
      setContact(next);
      setNotice(next.lastCheck ? checkNotice[next.lastCheck] ?? null : null);
    } catch {
      setError('pointDetails.telegramActionError');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/seller/telegram-contact', { method: 'DELETE' });
      if (!response.ok) {
        setError('pointDetails.telegramActionError');
        return;
      }
      setContact((await response.json() as { telegram: TelegramContactView }).telegram);
      setLink(null);
      onLinkedChange(false);
    } catch {
      setError('pointDetails.telegramActionError');
    } finally {
      setBusy(false);
    }
  }

  const off = disabled || busy;
  return (
    <div className="fld" data-testid="telegram-contact-block">
      <div className={frame.pointChannelHead}>
        {/* eslint-disable-next-line @next/next/no-img-element -- mockup brand mark */}
        <img src={TELEGRAM_ICON} alt="" style={{ width: 20, height: 20, flex: 'none' }} />
        <span className="ts">Telegram</span>
      </div>
      {contact && !contact.botAvailable && contact.status === 'none' && (
        <p className="c c2" data-testid="telegram-unavailable">{t('pointDetails.telegramUnavailable')}</p>
      )}
      {contact && contact.botAvailable && contact.status === 'none' && (
        <>
          {link ? (
            <div className="banner info" role="status" data-testid="telegram-link" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere' }}>
              <p className="c" style={{ margin: 0 }}>{t('pointDetails.telegramWaiting')}</p>
              <a className="btn btn-p" href={link.botUrl} target="_blank" rel="noopener noreferrer" data-testid="telegram-bot-link" style={{ alignSelf: 'flex-start' }}>
                {t('pointDetails.telegramOpenBot')}
              </a>
            </div>
          ) : (
            <button type="button" className="btn btn-o" data-testid="telegram-connect" style={{ alignSelf: 'flex-start', textAlign: 'left' }} onClick={() => void connect()} disabled={off}>
              {t('pointDetails.telegramConnectShort')}
            </button>
          )}
          <details data-testid="telegram-why-bot">
            <summary className="c" style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', cursor: 'pointer', color: 'var(--primary-text)' }}>
              {t('pointDetails.telegramWhyBot')}
            </summary>
            <p className="c c2" style={{ marginTop: 4 }}>{t('pointDetails.telegramConnectHelp')}</p>
          </details>
        </>
      )}
      {contact && contact.status === 'linked' && (
        <>
          {contact.username ? (
            <p className="c" data-testid="telegram-status" style={{ display: 'flex', alignItems: 'center', gap: 6, overflowWrap: 'anywhere' }}>
              <Ic name="check" className="sm" style={{ color: 'var(--success)', flex: 'none' }} />
              {t('pointDetails.telegramLinkedAs', { username: contact.username })}
            </p>
          ) : (
            <div className={`banner info ${frame.pointNoticeBanner}`} data-testid="telegram-no-username">
              <Ic name="info" className="sm" style={{ color: 'var(--info)', flex: 'none', marginTop: 2 }} /><p className={`c ${frame.pointNoticeText}`}>{t('pointDetails.telegramNoUsername')}</p>
            </div>
          )}
          <button type="button" role="switch" aria-checked={linked} className={frame.editorCard} data-testid="telegram-show-switch"
            onClick={() => onLinkedChange(!linked)} disabled={disabled}>
            <div style={{ flex: '1 1 8rem', minWidth: 0 }}>
              <div className={frame.sourceTitle}>{t('pointDetails.telegramShowPoint')}</div>
              <p className={frame.sourceHint}>{t('pointDetails.telegramShowHelp')}</p>
            </div>
            <span className={`sw${linked ? ' on' : ''}`} aria-hidden="true" />
          </button>
          {contact.botAvailable && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} data-testid="telegram-refresh" onClick={() => void refresh()} disabled={off}>{t('pointDetails.telegramRefresh')}</button>
              <button type="button" className={`btn btn-g sm ${frame.hoursBtnSm}`} data-testid="telegram-disconnect" onClick={() => void disconnect()} disabled={off}>{t('pointDetails.telegramDisconnect')}</button>
            </div>
          )}
        </>
      )}
      {notice && <p className="c" role="status" data-testid="telegram-notice">{t(notice)}</p>}
      {error && <ErrorLine id="telegram-contact-error">{t(error)}</ErrorLine>}
    </div>
  );
}
