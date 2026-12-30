'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AddressDirectorySuggestion } from '@/modules/address-directory/contracts/address-directory.contract';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import { Ic } from '../_kaida/ui';
import frame from '../_kaida/seller-screen.module.css';

type Props = {
  id: string;
  label: string;
  visibleLabel?: string;
  value: string;
  onChange: (value: string) => void;
  selectedEntryId: string | null;
  onSelectedEntryIdChange?: (value: string | null) => void;
  onSelectAddress?: (suggestion: AddressDirectorySuggestion) => void;
  placeholder: string;
  hint?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  required?: boolean;
  autoComplete?: string;
};

export function AddressSuggestionInput({
  id,
  label,
  visibleLabel,
  value,
  onChange,
  selectedEntryId,
  onSelectedEntryIdChange,
  onSelectAddress,
  placeholder,
  hint,
  disabled,
  invalid,
  describedBy,
  required,
  autoComplete = 'off',
}: Props) {
  const { t } = useSellerI18n();
  const menu = useRef<HTMLDivElement>(null);
  const [suggestions, setSuggestions] = useState<AddressDirectorySuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const query = value.trim();
  const open = focused && !selectedEntryId && suggestions.length > 0;

  useLayoutEffect(() => {
    const list = menu.current;
    const field = list?.parentElement;
    if (!open || !list || !field) return;
    const scroller = field.closest('.body, .sheet');
    const viewport = window.visualViewport;
    function fit() {
      if (!list || !field) return;
      const rect = field.getBoundingClientRect();
      const bounds = scroller?.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const above = rect.top - Math.max(top, bounds?.top ?? top);
      const below = Math.min(bottom, bounds?.bottom ?? bottom) - rect.bottom;
      const flip = below < 180 && above > below;
      list.toggleAttribute('data-above', flip);
      list.style.setProperty('--available-height', `${Math.max(0, (flip ? above : below) - 8)}px`);
    }
    fit();
    scroller?.addEventListener('scroll', fit);
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      scroller?.removeEventListener('scroll', fit);
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
    };
  }, [open]);

  useEffect(() => {
    if (!focused || selectedEntryId || query.length < 3) {
      const timer = window.setTimeout(() => { setSuggestions([]); setLoading(false); }, 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetch(`/api/seller/address-suggestions?${new URLSearchParams({ q: query })}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => response.ok ? (await response.json() as { suggestions: AddressDirectorySuggestion[] }).suggestions : [])
        .then((found) => { if (controller.signal.aborted) return; setSuggestions(found); setActive(-1); })
        .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setSuggestions([]); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [focused, query, selectedEntryId]);

  function change(next: string) {
    if (selectedEntryId) onSelectedEntryIdChange?.(null);
    setSuggestions([]);
    setActive(-1);
    request.current?.abort();
    onChange(next);
  }

  function choose(suggestion: AddressDirectorySuggestion) {
    if (onSelectAddress) onSelectAddress(suggestion);
    else {
      onChange(suggestion.addressText);
      onSelectedEntryIdChange?.(suggestion.id);
    }
    setSuggestions([]);
    setActive(-1);
  }

  useEffect(() => {
    if (open && active >= 0) menu.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => index <= 0 ? suggestions.length - 1 : index - 1);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(suggestions[active]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setSuggestions([]);
      setActive(-1);
    }
  }

  const inputDescribedBy = [
    describedBy,
    selectedEntryId ? `${id}-status` : hint ? `${id}-hint` : null,
  ].filter(Boolean).join(' ') || undefined;

  return (
    <div className="fld" style={{ position: 'relative' }}>
      <label htmlFor={id}>{visibleLabel ?? label}</label>
      <div style={{ position: 'relative' }}>
        <input
          id={id}
          className={`inp${invalid ? ' er' : ''}`}
          value={value}
          maxLength={500}
          autoComplete={autoComplete}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={inputDescribedBy}
          aria-autocomplete="list"
          aria-controls={open ? `${id}-suggestions` : undefined}
          aria-activedescendant={open && active >= 0 ? `${id}-suggestion-${active}` : undefined}
          required={required}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 100)}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
        />
        {loading && <span className="spin" aria-hidden="true" style={{ position: 'absolute', right: 12, top: 14 }} />}
      </div>
      {!selectedEntryId && hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
      {open && (
        <div ref={menu} id={`${id}-suggestions`} role="listbox" className={`card ${frame.addrDropdown}`}>
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion.id}
              id={`${id}-suggestion-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`li ${frame.addrOption}${index === active ? ` ${frame.addrOptionActive}` : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(suggestion)}
            >
              <Ic name={suggestion.kind === 'marketplace' || suggestion.kind === 'retail' ? 'store' : 'pin'} className="pt" />
              <span className={frame.sourceBody}><span className={`ts ${frame.sourceTitle}`}>{suggestion.displayName}</span><span className={frame.sourceHint}>{suggestion.addressText}</span></span>
            </button>
          ))}
          <a className={`c c2 ${frame.addrOsmLink}`} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors · ODbL</a>
        </div>
      )}
      {selectedEntryId && (
        <div id={`${id}-status`} className={`banner soft ${frame.addrSelected}`} aria-live="polite">
          <div className={frame.pointChannelHead}><Ic name="check" className="ok" /><span className={`ts ${frame.sourceTitle}`}>{t('points.addressFound')}</span></div>
          <a className="c c2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>© OpenStreetMap contributors · ODbL</a>
        </div>
      )}
    </div>
  );
}
