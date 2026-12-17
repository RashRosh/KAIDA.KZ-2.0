'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import type { Locale } from '../../../i18n/config';
import { searchQuerySchema } from '../../../modules/search/contracts/search.contract';
import { Ic } from '../../seller/_kaida/ui';
import { BuyerScreen } from './buyer-ui';
import { KaidaMark } from './KaidaMark';
import { KaidaPulseLoader } from './KaidaPulseLoader';
import { KaidaWordmark, SearchIcon } from './SearchIcon';
import { writeIntroMarker } from './intro-marker';
import { setFirstEntryHandoff } from './search-intent';
import { useSellerEntry } from './seller-entry';
import { formatAmount } from '../../_components/format-amount';
import styles from './first-entry.module.css';

// First Entry (`/welcome`): onboarding start page with a one-shot choreographed demo on the first visit.
const DEMO_SEEN_KEY = 'kaida_fe_demo_seen';
const MARK_BASE_HEIGHT = 86;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// The names are always written in their own language, so they are not part of the string catalog.
const LANGUAGES: { locale: Locale; short: string; name: string }[] = [
  { locale: 'ru', short: 'РУС', name: 'Русский' },
  { locale: 'kk', short: 'ҚАЗ', name: 'Қазақша' },
];

type DemoPhase = 'pending' | 'typing' | 'launch' | 'radar' | 'morph' | 'fly' | 'final' | 'off';

type FlightSpec = {
  startCx: number;
  startCy: number;
  endCx: number;
  endCy: number;
  ctrlX: number;
  ctrlY: number;
  startScale: number;
  endScale: number;
};

const ACTIVE_PHASES = new Set<DemoPhase>(['typing', 'launch', 'radar', 'morph', 'fly']);

export function FirstEntryScreen() {
  const { locale, setLocale, t } = useI18n();
  const router = useRouter();
  const seller = useSellerEntry();
  const input = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const arrowSlotRef = useRef<HTMLSpanElement>(null);
  const tileRef = useRef<HTMLDivElement>(null);
  const launchOverlayRef = useRef<HTMLDivElement>(null);
  const launchArrowRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const photoImgRef = useRef<HTMLImageElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const activeAnims = useRef<Animation[]>([]);

  const [query, setQuery] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Starts in 'pending' so neither the card, placeholder, `?`, nor fallback font flashes before ready.
  const [phase, setPhase] = useState<DemoPhase>('pending');
  const [photoAppearing, setPhotoAppearing] = useState(false);
  const [flight, setFlight] = useState<FlightSpec | null>(null);
  const [justLanded, setJustLanded] = useState(false);
  const [arrowReturned, setArrowReturned] = useState(false);

  // First Entry is shown: the intro marker is set (separate from the demo flag below).
  useEffect(() => { writeIntroMarker(); }, []);

  useEffect(() => {
    router.prefetch('/');
    router.prefetch('/nearby');
  }, [router]);

  const cancelActiveAnims = useCallback(() => {
    for (const anim of activeAnims.current) {
      try { anim.cancel(); } catch { /* ignore */ }
    }
    activeAnims.current = [];
  }, []);

  const finishDemo = useCallback(() => {
    cancelActiveAnims();
    setFlight(null);
    setPhotoAppearing(false);
    setPhase((current) => ACTIVE_PHASES.has(current) ? 'final' : current);
  }, [cancelActiveAnims]);

  function stopDemo() {
    cancelActiveAnims();
    setFlight(null);
    setPhotoAppearing(false);
    setJustLanded(false);
    setArrowReturned(false);
    setPhase('off');
  }

  // Decide once per page load; wait briefly for webfont ready on first visit so H1 never snaps mid-scene.
  const demoDecided = useRef(false);
  useIsomorphicLayoutEffect(() => {
    if (demoDecided.current) return;
    demoDecided.current = true;
    let seen = true;
    try {
      seen = window.localStorage.getItem(DEMO_SEEN_KEY) === '1';
      if (!seen) window.localStorage.setItem(DEMO_SEEN_KEY, '1');
    } catch {
      // No storage: no demo.
    }
    const shouldPlay = !seen
      && !document.hidden
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!shouldPlay) {
      setPhase((current) => current === 'off' ? current : 'final');
      return;
    }

    const startTyping = () => setPhase((current) => current === 'off' ? current : 'typing');
    if (!document.fonts || document.fonts.status === 'loaded') {
      startTyping();
      return;
    }
    let settled = false;
    const finishWait = () => {
      if (settled) return;
      settled = true;
      startTyping();
    };
    const timer = window.setTimeout(finishWait, 220);
    document.fonts.ready.then(() => {
      window.clearTimeout(timer);
      finishWait();
    }).catch(() => {
      window.clearTimeout(timer);
      finishWait();
    });
  }, []);

  // Phase timers: typing -> launch (once "Мёд горный" finishes typing), radar -> morph.
  useEffect(() => {
    if (phase === 'typing') {
      const id = window.setTimeout(() => setPhase('launch'), 820);
      return () => window.clearTimeout(id);
    }
    if (phase === 'radar') {
      const id = window.setTimeout(() => {
        setPhotoAppearing(false);
        setPhase('morph');
      }, 1250);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [phase]);

  // Phase 2 ('launch'): purple 44x44 arrow button detaches from search bar, spins & expands down into 144x144 frosted white radar tile while white arrow morphs into purple `?`.
  useIsomorphicLayoutEffect(() => {
    if (phase !== 'launch') return;
    const tile = tileRef.current;
    const arrowSlot = arrowSlotRef.current;
    const purpleOverlay = launchOverlayRef.current;
    const launchArrow = launchArrowRef.current;
    if (!tile || !arrowSlot) {
      setPhase('radar');
      return;
    }

    const arrowRect = arrowSlot.getBoundingClientRect();
    const tileRect = tile.getBoundingClientRect();
    if (arrowRect.width <= 0 || tileRect.width <= 0) {
      setPhase('radar');
      return;
    }

    const arrowCx = arrowRect.left + arrowRect.width / 2;
    const arrowCy = arrowRect.top + arrowRect.height / 2;
    const tileCx = tileRect.left + tileRect.width / 2;
    const tileCy = tileRect.top + tileRect.height / 2;
    const fromDx = arrowCx - tileCx;
    const fromDy = arrowCy - tileCy;
    const fromScale = arrowRect.width / tileRect.width;

    let cancelled = false;
    const anims: Animation[] = [];

    // 1. Anticipation squeeze, then strong ease-in-out 360deg spin & expand from 44x44 -> 144x144 (Emil/LottieFiles on-screen curve).
    const tileSpinDown = tile.animate(
      [
        { transform: `translate(${fromDx.toFixed(2)}px, ${fromDy.toFixed(2)}px) scale(${fromScale.toFixed(4)}) rotate(0deg)` },
        { transform: `translate(${fromDx.toFixed(2)}px, ${fromDy.toFixed(2)}px) scale(${(fromScale * 0.91).toFixed(4)}) rotate(-10deg)`, offset: 0.1 },
        { transform: `translate(${(fromDx * 0.34).toFixed(2)}px, ${(fromDy * 0.45).toFixed(2)}px) scale(0.72) rotate(195deg)`, offset: 0.52 },
        { transform: 'translate(0px, 0px) scale(1) rotate(360deg)' },
      ],
      { duration: 680, easing: 'cubic-bezier(0.76, 0, 0.24, 1)', fill: 'forwards' },
    );
    anims.push(tileSpinDown);

    // 2. Purple square surface smoothly morphs into frosted white glass across peak spin velocity.
    if (purpleOverlay) {
      const purpleFade = purpleOverlay.animate(
        [
          { opacity: 1 },
          { opacity: 1, offset: 0.22 },
          { opacity: 0 },
        ],
        { duration: 540, delay: 90, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
      );
      anims.push(purpleFade);
    }

    // 3. White arrow dissolves during peak rotational speed so the eye reads one seamless arrow -> `?` morph.
    if (launchArrow) {
      const arrowMorphOut = launchArrow.animate(
        [
          { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' },
          { opacity: 0, transform: 'scale(0.65)', filter: 'blur(3px)' },
        ],
        { duration: 280, delay: 120, easing: 'cubic-bezier(0.3, 0, 1, 1)', fill: 'forwards' },
      );
      anims.push(arrowMorphOut);
    }

    // 4. Big upright purple `?` emerges with emphasized deceleration inside the frosted white square.
    const markEl = tile.querySelector('svg[data-kaida-mark="true"]');
    if (markEl) {
      const markMorphIn = markEl.animate(
        [
          { opacity: 0, transform: 'skewX(7.35deg) scale(0.56)', filter: 'blur(3px)' },
          { opacity: 0, transform: 'skewX(7.35deg) scale(0.64)', filter: 'blur(3px)', offset: 0.28 },
          { opacity: 1, transform: 'skewX(7.35deg) scale(1)', filter: 'blur(0px)' },
        ],
        { duration: 560, delay: 90, easing: 'cubic-bezier(0.05, 0.7, 0.1, 1)', fill: 'forwards' },
      );
      anims.push(markMorphIn);
    }

    activeAnims.current = anims;

    Promise.all(anims.map((a) => a.finished))
      .then(() => {
        if (cancelled) return;
        setPhase('radar');
      })
      .catch(() => { /* cancelled cleanly on interruption */ });

    return () => {
      cancelled = true;
      for (const anim of anims) {
        try { anim.cancel(); } catch { /* ignore */ }
      }
    };
  }, [phase]);

  // Phase 4 ('morph'): live-measured FLIP glide of the glass radar tile directly into the 96x96 honey photo + card unfold.
  // Radar waves keep pulsing until the honey photo begins revealing (240ms into morph).
  useIsomorphicLayoutEffect(() => {
    if (phase !== 'morph') return;
    const tile = tileRef.current;
    const photo = photoRef.current;
    const card = cardRef.current;
    const photoImg = photoImgRef.current;
    if (!tile || !photo || !card) {
      setPhase('final');
      return;
    }

    const tileRect = tile.getBoundingClientRect();
    const photoRect = photo.getBoundingClientRect();
    const tileCx = tileRect.left + tileRect.width / 2;
    const tileCy = tileRect.top + tileRect.height / 2;
    const photoCx = photoRect.left + photoRect.width / 2;
    const photoCy = photoRect.top + photoRect.height / 2;
    const dx = photoCx - tileCx;
    const dy = photoCy - tileCy;
    const scale = tileRect.width > 0 ? photoRect.width / tileRect.width : 0.6667;

    let cancelled = false;
    const anims: Animation[] = [];
    const quietTimer = window.setTimeout(() => {
      if (!cancelled) setPhotoAppearing(true);
    }, 240);

    // 1. Glass tile glides & shrinks onto the 96x96 photo frame with strong ease-in-out deceleration.
    const tileGlide = tile.animate(
      [
        { transform: 'translate(0px, 0px) scale(1)' },
        { transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) scale(${scale.toFixed(4)})` },
      ],
      { duration: 640, easing: 'cubic-bezier(0.76, 0, 0.24, 1)', fill: 'forwards' },
    );
    anims.push(tileGlide);

    // 2. Card unfolds organically rightward out from the landed photo (MD3 Standard deceleration).
    const cardUnfold = card.animate(
      [
        { opacity: 0, clipPath: 'inset(0 68% 0 0 round 12px)' },
        { opacity: 1, clipPath: 'inset(0 36% 0 0 round 12px)', offset: 0.32 },
        { opacity: 1, clipPath: 'inset(0 0 0 0 round 12px)' },
      ],
      { duration: 540, delay: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
    );
    anims.push(cardUnfold);

    // 3. Real mountain honey photo blooms inside the 96x96 frame (MD3 Emphasized Decelerate + blur mask).
    if (photoImg) {
      const photoBloom = photoImg.animate(
        [
          { opacity: 0, transform: 'scale(1.07)', filter: 'blur(3px)' },
          { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' },
        ],
        { duration: 440, delay: 250, easing: 'cubic-bezier(0.05, 0.7, 0.1, 1)', fill: 'forwards' },
      );
      anims.push(photoBloom);
    }

    activeAnims.current = anims;

    Promise.all(anims.map((a) => a.finished))
      .then(() => {
        if (cancelled) return;
        const markEl = tile.querySelector('svg[data-kaida-mark="true"]');
        const logoQEl = headerRef.current?.querySelector('[data-kaida-wordmark-q="true"]');
        if (!markEl || !logoQEl) {
          setPhase('final');
          return;
        }
        const markRect = markEl.getBoundingClientRect();
        const logoQRect = logoQEl.getBoundingClientRect();
        if (markRect.height <= 0 || logoQRect.height <= 0) {
          setPhase('final');
          return;
        }
        const startCx = markRect.left + markRect.width / 2;
        const startCy = markRect.top + markRect.height / 2;
        const endCx = logoQRect.left + logoQRect.width / 2;
        const endCy = logoQRect.top + logoQRect.height / 2;
        // Single smooth quadratic Bézier control point bowed gracefully to the right in viewport coordinates.
        const arcBow = Math.min(138, Math.max(92, Math.abs(endCy - startCy) * 0.3));
        const ctrlX = Math.max(startCx, endCx) + arcBow;
        const ctrlY = startCy + (endCy - startCy) * 0.44;

        setFlight({
          startCx,
          startCy,
          endCx,
          endCy,
          ctrlX,
          ctrlY,
          startScale: markRect.height / MARK_BASE_HEIGHT,
          endScale: logoQRect.height / MARK_BASE_HEIGHT,
        });
        setPhase('fly');
      })
      .catch(() => { /* cancelled cleanly on interruption */ });

    return () => {
      cancelled = true;
      window.clearTimeout(quietTimer);
      for (const anim of anims) {
        try { anim.cancel(); } catch { /* ignore */ }
      }
    };
  }, [phase]);

  // Phase 5 ('fly'): pure mathematical quadratic Bézier arc flight of `?` up into `kaida?`.
  // Subtracts the containing block's exact (left, top) before applying offset-path so landing is 0.00px exact.
  useIsomorphicLayoutEffect(() => {
    if (phase !== 'fly' || !flight) return;
    const el = flyRef.current;
    if (!el) {
      setPhase('final');
      return;
    }

    const base = el.getBoundingClientRect();
    const sx = flight.startCx - base.left;
    const sy = flight.startCy - base.top;
    const cx = flight.ctrlX - base.left;
    const cy = flight.ctrlY - base.top;
    const ex = flight.endCx - base.left;
    const ey = flight.endCy - base.top;

    let cancelled = false;
    const supportsOffsetPath = typeof CSS !== 'undefined' && CSS.supports('offset-path', 'path("M 0 0 Q 10 10 20 20")');
    const pathD = `M ${sx.toFixed(2)} ${sy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    const midScale = (flight.startScale + flight.endScale) * 0.56;

    const anim = supportsOffsetPath
      ? el.animate(
        [
          {
            offsetPath: `path("${pathD}")`,
            offsetRotate: '0deg',
            offsetDistance: '0%',
            transform: `skewX(7.35deg) scale(${flight.startScale.toFixed(4)})`,
          },
          {
            offsetPath: `path("${pathD}")`,
            offsetRotate: '0deg',
            offsetDistance: '48%',
            transform: `skewX(2.4deg) scale(${midScale.toFixed(4)})`,
            offset: 0.46,
          },
          {
            offsetPath: `path("${pathD}")`,
            offsetRotate: '0deg',
            offsetDistance: '100%',
            transform: `skewX(0deg) scale(${flight.endScale.toFixed(4)})`,
          },
        ],
        { duration: 940, easing: 'cubic-bezier(0.65, 0, 0.22, 1)', fill: 'forwards' },
      )
      : el.animate(
        [
          { transform: `translate(${(sx - base.width / 2).toFixed(2)}px, ${(sy - base.height / 2).toFixed(2)}px) skewX(7.35deg) scale(${flight.startScale.toFixed(4)})` },
          { transform: `translate(${(ex - base.width / 2).toFixed(2)}px, ${(ey - base.height / 2).toFixed(2)}px) skewX(0deg) scale(${flight.endScale.toFixed(4)})` },
        ],
        { duration: 860, easing: 'cubic-bezier(0.65, 0, 0.22, 1)', fill: 'forwards' },
      );

    activeAnims.current = [anim];

    anim.finished
      .then(() => {
        if (cancelled) return;
        setFlight(null);
        setJustLanded(true);
        setArrowReturned(true);
        setPhase('final');
      })
      .catch(() => { /* cancelled cleanly on interruption */ });

    return () => {
      cancelled = true;
      try { anim.cancel(); } catch { /* ignore */ }
    };
  }, [phase, flight]);

  // Clear the subtle landing halo after it finishes.
  useEffect(() => {
    if (!justLanded) return;
    const id = window.setTimeout(() => setJustLanded(false), 380);
    return () => window.clearTimeout(id);
  }, [justLanded]);

  // Backgrounding the tab, enabling reduced motion, scrolling, or resizing settles cleanly to the final frame.
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onHidden = () => { if (document.hidden) finishDemo(); };
    const onReduce = () => { if (reduceMotion.matches) finishDemo(); };
    const onGeometryChange = () => { finishDemo(); };
    const mainEl = mainRef.current;
    document.addEventListener('visibilitychange', onHidden);
    reduceMotion.addEventListener('change', onReduce);
    window.addEventListener('resize', onGeometryChange);
    mainEl?.addEventListener('scroll', onGeometryChange, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      reduceMotion.removeEventListener('change', onReduce);
      window.removeEventListener('resize', onGeometryChange);
      mainEl?.removeEventListener('scroll', onGeometryChange);
    };
  }, [finishDemo]);

  // The language applies at once: the demo is not replayed, the typed text and the route stay.
  function chooseLanguage(next: Locale) {
    if (next === locale) return;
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
    // S15C / D0: this navigation is a deliberate search; the one-shot in-memory handoff tells Search so (never in the URL).
    setFirstEntryHandoff(parsed.data);
    router.push(`/?${new URLSearchParams({ q: parsed.data })}`);
  }

  const playing = ACTIVE_PHASES.has(phase);
  const pending = phase === 'pending';
  const showLoader = phase === 'launch' || phase === 'radar' || phase === 'morph';
  const cardHidden = phase === 'pending' || phase === 'typing' || phase === 'launch' || phase === 'radar';
  const showVisualQuery = playing && !query;
  const showReturnArrow = !query && (phase === 'fly' || (phase === 'final' && arrowReturned));
  const demoQuery = t('start.demoQuery');
  const focusField = () => { stopDemo(); input.current?.focus(); };

  return (
    <BuyerScreen
      section="search"
      overlay={seller.modal}
      className={`${styles.screen}${pending ? ` ${styles.pendingScreen}` : ''}`}
      top={(
        <header ref={headerRef} className={styles.header}>
          <span className={`${styles.wordmarkSlot}${justLanded ? ` ${styles.wordmarkLanded}` : ''}`}>
            <KaidaWordmark markHidden={playing || pending} />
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
        className={`body ${styles.main}${pending ? ` ${styles.pending}` : ''}${playing ? ` fe-live ${styles.playing}` : ''}${phase === 'typing' ? ` ${styles.phaseTyping}` : ''}${phase === 'launch' ? ` ${styles.phaseLaunch}` : ''}${phase === 'radar' ? ` ${styles.phaseRadar}` : ''}${phase === 'morph' ? ` ${styles.phaseMorph}` : ''}${phase === 'fly' ? ` ${styles.phaseFly}` : ''}`}
      >
        <div className={styles.glow} aria-hidden="true" />
        <div className={styles.hero}>
          <h1>{t('start.title.1')}{' '}{t('start.title.2')}{' '}{t('start.title.3')}</h1>
          <p>{t('start.sub')}</p>
        </div>
        <form role="search" aria-label={t('search.area')} className={styles.search} onSubmit={submit} noValidate>
          <SearchIcon name="search" />
          <div className={styles.field}>
            <input
              ref={input}
              id="product-query"
              name="q"
              type="search"
              aria-label={t('search.question')}
              placeholder={playing || pending ? '' : t('start.placeholder')}
              value={query}
              readOnly={leaving}
              onChange={(event) => { setQuery(event.target.value); setInvalid(false); }}
              onPointerDown={stopDemo}
              onFocus={stopDemo}
              onKeyDown={stopDemo}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'search-validation' : undefined}
              autoComplete="off"
              enterKeyHint="search"
            />
            {showVisualQuery && (
              <span
                className={`${styles.visualQuery}${phase === 'typing' ? ` ${styles.visualQueryTyping}` : ''}${phase === 'fly' ? ` ${styles.visualQueryExit}` : ''}`}
                aria-hidden="true"
              >
                {demoQuery}
              </span>
            )}
            {phase === 'fly' && !query && (
              <span className={styles.visualPlaceholder} aria-hidden="true">{t('start.placeholder')}</span>
            )}
          </div>
          {query.trim() !== '' && (
            <button type="submit" className={styles.arrow} aria-label={t('search.submit')} disabled={leaving}>
              <SearchIcon name="arrow" />
            </button>
          )}
          {(phase === 'typing' || phase === 'launch') && !query && (
            <span
              ref={arrowSlotRef}
              className={`${styles.arrow} ${phase === 'typing' ? styles.visualArrow : styles.visualArrowGhost}`}
              aria-hidden="true"
            >
              <SearchIcon name="arrow" />
            </span>
          )}
          {showReturnArrow && (
            <span
              className={`${styles.arrow} ${phase === 'fly' ? styles.visualArrowReturn : styles.visualArrowSettled}`}
              aria-hidden="true"
              onClick={focusField}
            >
              <SearchIcon name="arrow" />
            </span>
          )}
        </form>
        <p className={styles.note}><SearchIcon name="check" />{t('start.note')}</p>
        {invalid && <div className="fld"><p id="search-validation" className="emsg" role="alert"><Ic name="alert" />{t('search.validation')}</p></div>}
        {phase !== 'off' && (
          <div className={styles.demo} aria-hidden="true" onClick={focusField}>
            {showLoader && (
              <div className={styles.loader} data-testid="welcome-loader-stage">
                <div ref={tileRef} className={styles.loaderTile}>
                  <KaidaPulseLoader
                    mode="welcome-beat"
                    decorative
                    pulseActive={phase === 'radar' || (phase === 'morph' && !photoAppearing)}
                    dissolveSurface={phase === 'morph'}
                  />
                  {phase === 'launch' && (
                    <div ref={launchOverlayRef} className={styles.launchPurple} aria-hidden="true">
                      <span ref={launchArrowRef} className={styles.launchArrow}>
                        <SearchIcon name="arrow" />
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
            <WelcomeDemoCard
              cardRef={cardRef}
              photoRef={photoRef}
              photoImgRef={photoImgRef}
              hidden={cardHidden}
              morphing={phase === 'morph'}
            />
          </div>
        )}
        {phase === 'fly' && flight && (
          <div
            ref={flyRef}
            className={styles.flyMark}
            data-testid="welcome-flying-mark"
            aria-hidden="true"
          >
            <KaidaMark className={styles.flySvg} />
          </div>
        )}
      </main>
      <a href="/seller" className={styles.seller} onClick={(event) => void seller.enter(event)}>
        <Ic name="store" />{t('start.sell')}
      </a>
    </BuyerScreen>
  );
}

function WelcomeDemoCard({
  cardRef,
  photoRef,
  photoImgRef,
  hidden,
  morphing,
}: {
  cardRef: RefObject<HTMLElement | null>;
  photoRef: RefObject<HTMLDivElement | null>;
  photoImgRef: RefObject<HTMLImageElement | null>;
  hidden: boolean;
  morphing: boolean;
}) {
  const { t } = useI18n();

  return (
    <article
      ref={cardRef}
      className={`${styles.card}${hidden ? ` ${styles.cardHidden}` : ''}${morphing ? ` ${styles.cardMorphing}` : ''}`}
      data-testid="welcome-demo-card"
    >
      <div className={styles.cardMain}>
        <div ref={photoRef} className={styles.photo}>
          {/* eslint-disable-next-line @next/next/no-img-element -- optimized local demo asset */}
          <img ref={photoImgRef} src="/kaida/welcome-demo-honey.webp" alt="" width={96} height={96} />
          <span className={styles.fresh}>{t('start.ex1.fresh')}</span>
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
            <path className={styles.routeArc} d="M5 11Q15 -1 25 8" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
            <circle cx="26" cy="9" r="2.6" fill="var(--surface)" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          <span>{t('start.ex1.dist')}</span>
        </span>
        <span className={styles.contacts}>
          <SearchIcon name="phone" />
          <SearchIcon name="whatsapp" />
        </span>
      </div>
    </article>
  );
}
