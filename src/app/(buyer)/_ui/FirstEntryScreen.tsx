'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import type { Locale } from '../../../i18n/config';
import { searchQuerySchema } from '../../../modules/search/contracts/search.contract';
import { Ic } from '../../seller/_kaida/ui';
import { BuyerScreen } from './buyer-ui';
import { KaidaMark } from './KaidaMark';
import { ProductSuggestionList, useProductSuggestions, type SuggestedProduct } from './product-suggestions';
import { KaidaWordmark, SearchIcon } from './SearchIcon';
import { writeIntroMarker } from './intro-marker';
import { setFirstEntryHandoff } from './search-intent';
import { useSellerEntry } from './seller-entry';
import { formatAmount } from '../../_components/format-amount';
import styles from './first-entry.module.css';

// First Entry (`/welcome`): onboarding start page with a one-shot choreographed demo on the first visit.
const DEMO_SEEN_KEY = 'kaida_fe_demo_seen';
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// The names are always written in their own language, so they are not part of the string catalog.
const LANGUAGES: { locale: Locale; short: string; name: string }[] = [
  { locale: 'ru', short: 'РУС', name: 'Русский' },
  { locale: 'kk', short: 'ҚАЗ', name: 'Қазақша' },
];

const HONEY = '/kaida/welcome-demo-honey.webp';
type DemoPhase = 'pending' | 'playing' | 'final' | 'off';

function fitWelcome(main: HTMLElement, note: HTMLElement) {
  main.removeAttribute('data-brief');
  const pane = main.getBoundingClientRect();
  if (pane.bottom - note.getBoundingClientRect().bottom < Math.min(330, pane.width * 0.9)) {
    main.setAttribute('data-brief', '');
  }
}

export function FirstEntryScreen() {
  const { locale, setLocale, t } = useI18n();
  const router = useRouter();
  const seller = useSellerEntry();
  const input = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLSpanElement>(null);
  const [query, setQuery] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [phase, setPhase] = useState<DemoPhase>('pending');
  const [suggestFocused, setSuggestFocused] = useState(false);
  const [suggestDismissed, setSuggestDismissed] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const playing = phase === 'playing';
  const demoQuery = t('start.demoQuery');
  // B-FUZZY-SUGGEST (D-2 = A): catalog suggestions on /welcome activate strictly after the D1.1 demo stops (`phase === 'off'`).
  const suggestions = useProductSuggestions(query, locale, phase === 'off' && suggestFocused && !leaving);
  const suggestOpen = phase === 'off' && suggestFocused && !suggestDismissed && !leaving && suggestions.length > 0;

  // First Entry is shown: the intro marker is set (separate from the demo flag below).
  useEffect(() => { writeIntroMarker(); }, []);

  useEffect(() => {
    router.prefetch('/');
    router.prefetch('/nearby');
  }, [router]);

  const finishDemo = useCallback(() => {
    setPhase((current) => current === 'off' ? current : 'final');
  }, []);

  function stopDemo() {
    setPhase('off');
  }

  const demoDecided = useRef(false);
  useIsomorphicLayoutEffect(() => {
    if (demoDecided.current) return;
    demoDecided.current = true;
    let play = false;
    try {
      if (window.localStorage.getItem(DEMO_SEEN_KEY) !== '1') {
        window.localStorage.setItem(DEMO_SEEN_KEY, '1');
        const prefersReduced = typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        play = !document.hidden && !prefersReduced;
      }
    } catch {
      // Without storage we cannot guarantee a one-shot demo.
    }
    setPhase((current) => current === 'off' ? current : play ? 'playing' : 'final');
  }, []);

  useIsomorphicLayoutEffect(() => {
    const main = mainRef.current;
    const note = noteRef.current;
    if (!main || !note) return;
    const fit = () => fitWelcome(main, note);
    const resize = () => { finishDemo(); fit(); };
    fit();
    window.addEventListener('resize', resize);
    void document.fonts.ready.then(() => { if (main.isConnected) fit(); });
    return () => window.removeEventListener('resize', resize);
  }, [finishDemo, locale]);

  // The form, language control and navigation never depend on the optional scene.
  useIsomorphicLayoutEffect(() => {
    if (!playing) return;
    const main = mainRef.current;
    const note = noteRef.current;
    const inp = input.current;
    const card = cardRef.current;
    const layer = layerRef.current;
    const q = transcriptRef.current;
    if (!main || !note || !inp || !card || !layer || !q) return;
    const controller = new AbortController();
    const { signal } = controller;
    const reduce = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    document.addEventListener('visibilitychange', finishDemo, { signal });
    reduce?.addEventListener?.('change', finishDemo, { signal });
    main.addEventListener('scroll', finishDemo, { passive: true, signal });
    const timeout = window.setTimeout(finishDemo, 1800);
    Promise.all([import('./welcome-flight'), document.fonts.ready]).then(([{ playFlight }]) => {
      if (signal.aborted) return;
      window.clearTimeout(timeout);
      fitWelcome(main, note);
      playFlight({ main, note, inp, card, layer, q, text: demoQuery, signal, finish: finishDemo });
    }).catch(() => { if (!signal.aborted) finishDemo(); });
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [playing, demoQuery, finishDemo]);

  // The language applies at once: the demo is not replayed, the typed text and the route stay.
  function chooseLanguage(next: Locale) {
    if (next === locale) return;
    finishDemo();
    // O-PERF-I18N (PO D-1 = A): the texts switch once the other language has arrived; without network nothing changes.
    void setLocale(next).then((applied) => { if (applied) router.refresh(); });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (leaving) return;
    const parsed = searchQuerySchema.safeParse(query);
    if (!parsed.success) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    setLeaving(true);
    setSuggestDismissed(true);
    setActiveSuggestion(-1);
    // S15C / D0: this navigation is a deliberate search; the one-shot in-memory handoff tells Search so (never in the URL).
    setFirstEntryHandoff(parsed.data);
    router.push(`/?${new URLSearchParams({ q: parsed.data })}`);
  }

  function chooseSuggestion(suggestion: SuggestedProduct) {
    if (leaving) return;
    setLeaving(true);
    setSuggestDismissed(true);
    setActiveSuggestion(-1);
    setFirstEntryHandoff(suggestion.name, undefined, { productId: suggestion.id, entry: 'suggestion' });
    router.push(`/?${new URLSearchParams({ q: suggestion.name, product: suggestion.id })}`);
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    stopDemo();
    if (!suggestOpen) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSuggestion((index) => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSuggestion((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === 'Enter' && activeSuggestion >= 0) {
      event.preventDefault();
      chooseSuggestion(suggestions[activeSuggestion]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setSuggestDismissed(true);
    }
  }

  const focusField = () => { stopDemo(); input.current?.focus(); };

  return (
    <BuyerScreen
      section="search"
      overlay={seller.modal}
      className={styles.screen}
      top={(
        <header className={styles.header}>
          <span className={styles.wordmarkSlot}>
            <KaidaWordmark />
          </span>
          <div className={styles.languages} role="group" aria-label={t('more.language')}>
            {LANGUAGES.map((language) => (
              <button
                key={language.locale}
                type="button"
                lang={language.locale}
                aria-label={language.name}
                aria-pressed={locale === language.locale}
                onClick={() => chooseLanguage(language.locale)}
              >
                {language.short}
              </button>
            ))}
          </div>
        </header>
      )}
    >
      <main
        ref={mainRef}
        data-demo-phase={phase}
        className={`body ${styles.main}${playing ? ` fe-live ${styles.playing}` : ''}`}
      >
        <div className={styles.glow} aria-hidden="true" />
        <div className={styles.hero}>
          <h1>{t('start.title.1')}{' '}{t('start.title.2')}{' '}{t('start.title.3')}</h1>
          <p>{t('start.sub')}</p>
        </div>
        <form role="search" aria-label={t('search.area')} className={styles.search} onSubmit={submit} noValidate
          onPointerDown={(event) => { if (!(event.target as Element).closest('button')) stopDemo(); }}
          onClick={(event) => { if (!(event.target as Element).closest('button')) focusField(); }}
        >
          <SearchIcon name="search" />
          <div className={styles.field}>
            <input
              ref={input}
              id="product-query"
              name="q"
              type="search"
              aria-label={t('search.question')}
              placeholder={t('start.placeholder')}
              value={query}
              readOnly={leaving}
              onChange={(event) => {
                stopDemo();
                setQuery(event.target.value);
                setInvalid(false);
                setSuggestDismissed(false);
                setActiveSuggestion(-1);
              }}
              onPointerDown={stopDemo}
              onFocus={() => { stopDemo(); setSuggestFocused(true); }}
              onBlur={() => { setSuggestFocused(false); setActiveSuggestion(-1); }}
              onKeyDown={onInputKeyDown}
              aria-autocomplete="list"
              aria-controls={suggestOpen ? 'welcome-product-suggestions' : undefined}
              aria-activedescendant={activeSuggestion >= 0 && suggestOpen ? `welcome-product-suggestions-option-${activeSuggestion}` : undefined}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'search-validation' : undefined}
              autoComplete="off"
              enterKeyHint="search"
            />
            {playing && <span ref={transcriptRef} className={styles.visualQuery} aria-hidden="true" />}
          </div>
          {query.trim() !== '' && (
            <button type="submit" className={styles.arrow} aria-label={t('search.submit')} disabled={leaving}>
              <SearchIcon name="arrow" />
            </button>
          )}
        </form>
        <p ref={noteRef} className={styles.note}><SearchIcon name="check" />{t('start.note')}</p>
        {invalid && <div className="fld"><p id="search-validation" className="emsg" role="alert"><Ic name="alert" />{t('search.validation')}</p></div>}
        {suggestOpen && (
          <div className={styles.suggestions}>
            <span className={styles.suggestionsLabel} aria-hidden="true">{t('search.catalogProducts')}</span>
            <ProductSuggestionList
              id="welcome-product-suggestions"
              label={t('card.suggestions')}
              suggestions={suggestions}
              activeIndex={activeSuggestion}
              onChoose={chooseSuggestion}
              variant="rows"
              query={query}
            />
          </div>
        )}
        {phase !== 'off' && (
          <div className={styles.demo} aria-hidden="true" onPointerDown={(event) => { event.preventDefault(); stopDemo(); focusField(); }} onClick={() => { stopDemo(); focusField(); }}>
            <WelcomeDemoCard cardRef={cardRef} hidden={playing || phase === 'pending'} />
            {playing && (
              <div className={styles.scene} ref={layerRef} data-testid="welcome-flight">
                <div data-space="">
                  <div data-stand="">
                    <canvas width={448} height={560} />
                    <KaidaMark />
                  </div>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element -- same local image as the landing target */}
                <img src={HONEY} alt="" width={320} height={320} />
              </div>
            )}
          </div>
        )}
      </main>
      <a href="/seller" className={styles.seller} onClick={(event) => { finishDemo(); void seller.enter(event); }}>
        <Ic name="store" />{t('start.sell')}
      </a>
    </BuyerScreen>
  );
}

export function WelcomeDemoCard({
  cardRef,
  hidden,
}: {
  cardRef?: RefObject<HTMLElement | null>;
  hidden?: boolean;
}) {
  const { t } = useI18n();

  return (
    <article
      ref={cardRef}
      className={`${styles.card}${hidden ? ` ${styles.cardHidden}` : ''}`}
      data-testid="welcome-demo-card"
    >
      <div className={styles.demoHead}>
        <span className={styles.fresh} data-testid="welcome-demo-badge">{t('start.demoBadge')}</span>
      </div>
      <div className={styles.cardMain}>
        <div className={styles.photo}>
          {/* eslint-disable-next-line @next/next/no-img-element -- optimized local demo asset */}
          <img src={HONEY} alt="" width={96} height={96} />
        </div>
        <div className={styles.details}>
          <p className={styles.product}>{t('start.ex1.name')}</p>
          <p className={styles.price}><strong>{formatAmount('3800')} ₸</strong>{' '}{t('start.ex1.priceUnit')}</p>
          <p className={styles.point}>{t('start.ex1.shop')}</p>
        </div>
      </div>
      <div className={styles.cardFooter}>
        <span className={styles.distance}>
          <svg viewBox="0 0 30 16" width="30" height="16" aria-hidden="true">
            <circle cx="3" cy="12" r="2.5" fill="currentColor" />
            <path d="M5 11Q15 -1 25 8" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
            <circle cx="26" cy="9" r="2.6" fill="var(--surface)" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          <span>{t('start.ex1.dist')}</span>
        </span>
      </div>
    </article>
  );
}
