'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import type { SellerTextInputResponse } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import {
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
  VOICE_SILENCE_PEAK,
} from '../../../modules/seller-voice-input/contracts/seller-voice-input.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { KaidaPulseLoader } from '../../(buyer)/_ui/KaidaPulseLoader';
import { clientRequestId } from '../../_components/client-request-id';
import { Bar, Ic, LoginRequired, Phone, Sheet } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { safeSellerBack } from './input-hub';
import { storeTextInputReview } from './SellerTextInput';
import { forgetVoiceRecording, rememberVoiceRecording } from './voice-memory';
import { RecorderError, startVoiceRecording, type ActiveRecording, type FinishedRecording } from './voice-recorder';
import styles from './voice-input.module.css';

// The field of «Текстовый список» (seller-ai-text-input): «Открыть как текст» puts the recognised text there.
const TEXT_STORAGE_KEY = 'kaida:text-input-text';
// Longer than the largest server-side STT (180 s) and parser (180 s) timeouts.
const CLIENT_WAIT_MS = 200_000;

type Failure =
  | 'micDenied' | 'micUnavailable' | 'unsupported' | 'tooShort' | 'noSpeech' | 'sttFailed' | 'parseFailed'
  | 'unavailable' | 'cancelled' | 'pointNotFound';

type Phase =
  | { kind: 'idle' }
  | { kind: 'requesting' }
  | { kind: 'recording' }
  | { kind: 'transcribing'; autoStopped: boolean }
  | { kind: 'drafting'; autoStopped: boolean }
  | { kind: 'failed'; failure: Failure };

type SellerState = { kind: 'loading' } | { kind: 'anonymous' } | { kind: 'error' } | { kind: 'ready'; seller: SellerView | null };

const FAILURE_TEXT: Record<Failure, MessageKey> = {
  micDenied: 'voice.micDenied',
  micUnavailable: 'voice.micUnavailable',
  unsupported: 'voice.unsupported',
  tooShort: 'voice.tooShort',
  noSpeech: 'voice.noSpeech',
  sttFailed: 'voice.sttFailed',
  parseFailed: 'voice.parseFailed',
  unavailable: 'voice.unavailable',
  cancelled: 'voice.cancelled',
  pointNotFound: 'textInput.pointNotFound',
};

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function transcriptionFailure(code: string | undefined): Failure {
  if (code === 'VOICE_INPUT_NO_SPEECH') return 'noSpeech';
  if (code === 'VOICE_INPUT_TOO_SHORT') return 'tooShort';
  if (code === 'VOICE_INPUT_UNAVAILABLE') return 'unavailable';
  return 'sttFailed';
}

export function SellerVoiceInputScreen() {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const requestedPoint = params.get('point') ?? params.get('at');
  const back = safeSellerBack(params.get('back'), '/seller');
  const [seller, setSeller] = useState<SellerState>({ kind: 'loading' });
  const [pointId, setPointId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [elapsed, setElapsed] = useState(0);
  const [leaving, setLeaving] = useState(false);
  // Mirrors `recording.current` for rendering: a held recording can be sent again without recording anew.
  const [hasRecording, setHasRecording] = useState(false);
  const recorder = useRef<ActiveRecording | null>(null);
  const startedAt = useRef(0);
  const recording = useRef<FinishedRecording | null>(null);
  const transcript = useRef<string | null>(null);
  // One id per recognised text and point: a retry of the drafting step never creates the same drafts twice.
  const requestId = useRef<string | null>(null);
  // Every attempt gets a number; a late answer of a cancelled or replaced attempt is ignored.
  const attempt = useRef(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/seller/me?locale=${locale}`, { cache: 'no-store' });
        if (!alive) return;
        if (response.status === 401) { setSeller({ kind: 'anonymous' }); return; }
        if (!response.ok) throw new Error('seller');
        const data = await response.json() as { seller: SellerView | null };
        if (!alive) return;
        const locations = data.seller?.locations ?? [];
        setSeller({ kind: 'ready', seller: data.seller });
        if (requestedPoint) {
          if (locations.some((location) => location.id === requestedPoint)) setPointId(requestedPoint);
          else setPhase({ kind: 'failed', failure: 'pointNotFound' });
        } else if (locations.length === 1) setPointId(locations[0]!.id);
      } catch {
        if (alive) setSeller({ kind: 'error' });
      }
    })();
    return () => { alive = false; };
  }, [locale, requestedPoint]);

  // Leaving the screen drops the microphone and any request in flight; the recording stays only if drafts opened.
  // A microphone still being granted is released when it arrives (see `start`): the attempt number moves on here.
  useEffect(() => () => {
    attempt.current += 1;
    recorder.current?.discard();
    recorder.current = null;
    abort.current?.abort();
  }, []);

  const isRecording = phase.kind === 'recording' || phase.kind === 'requesting';
  useEffect(() => {
    if (!isRecording) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isRecording]);

  const locations = seller.kind === 'ready' ? seller.seller?.locations ?? [] : [];
  const noPoint = seller.kind === 'ready' && locations.length === 0;
  const target = locations.find((location) => location.id === pointId) ?? null;

  const draft = useCallback(async (autoStopped: boolean) => {
    const text = transcript.current;
    const blob = recording.current;
    if (!text || !target) return;
    const mine = ++attempt.current;
    const controller = new AbortController();
    abort.current = controller;
    requestId.current ??= clientRequestId();
    setPhase({ kind: 'drafting', autoStopped });
    try {
      const response = await fetch('/api/seller/text-input', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, requestId: requestId.current, locationId: target.id }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CLIENT_WAIT_MS)]),
      });
      if (mine !== attempt.current) return;
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        if (mine !== attempt.current) return;
        if (body?.error?.code === 'TEXT_INPUT_REQUEST_CONFLICT') requestId.current = null;
        setPhase({ kind: 'failed', failure: 'parseFailed' });
        return;
      }
      const result = await response.json() as SellerTextInputResponse;
      if (mine !== attempt.current) return;
      storeTextInputReview(result);
      if (blob) rememberVoiceRecording(result.inputId, new Blob([blob.wav], { type: 'audio/wav' }));
      router.push(`/seller/text-input/review?input=${encodeURIComponent(result.inputId)}&source=voice`);
    } catch {
      if (mine === attempt.current) setPhase({ kind: 'failed', failure: controller.signal.aborted ? 'cancelled' : 'parseFailed' });
    }
  }, [router, target]);

  const transcribe = useCallback(async (autoStopped: boolean) => {
    const audio = recording.current;
    if (!audio || !target) return;
    const mine = ++attempt.current;
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ kind: 'transcribing', autoStopped });
    try {
      const response = await fetch('/api/seller/voice-input/transcriptions', {
        method: 'POST',
        headers: { 'content-type': 'audio/wav' },
        body: new Blob([audio.wav], { type: 'audio/wav' }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CLIENT_WAIT_MS)]),
      });
      if (mine !== attempt.current) return;
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        if (mine !== attempt.current) return;
        setPhase({ kind: 'failed', failure: transcriptionFailure(body?.error?.code) });
        return;
      }
      const { text } = await response.json() as { text: string };
      if (mine !== attempt.current) return;
      transcript.current = text;
      requestId.current = null;
      await draft(autoStopped);
    } catch {
      if (mine === attempt.current) setPhase({ kind: 'failed', failure: controller.signal.aborted ? 'cancelled' : 'sttFailed' });
    }
  }, [draft, target]);

  const stop = useCallback((autoStopped: boolean) => {
    const active = recorder.current;
    if (!active) return;
    recorder.current = null;
    const result = active.stop();
    if (result.seconds < VOICE_MIN_SECONDS) { setPhase({ kind: 'failed', failure: 'tooShort' }); return; }
    if (result.peak < VOICE_SILENCE_PEAK) { setPhase({ kind: 'failed', failure: 'noSpeech' }); return; }
    recording.current = result;
    setHasRecording(true);
    transcript.current = null;
    void transcribe(autoStopped);
  }, [transcribe]);

  useEffect(() => {
    if (phase.kind !== 'recording') return;
    const timer = window.setInterval(() => {
      const seconds = (performance.now() - startedAt.current) / 1000;
      setElapsed(Math.min(seconds, VOICE_MAX_SECONDS));
      if (seconds >= VOICE_MAX_SECONDS) stop(true);
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase.kind, stop]);

  async function start() {
    if (!target || isRecording) return;
    const mine = ++attempt.current;
    abort.current?.abort();
    recording.current = null;
    setHasRecording(false);
    transcript.current = null;
    requestId.current = null;
    forgetVoiceRecording();
    setElapsed(0);
    setPhase({ kind: 'requesting' });
    try {
      const active = await startVoiceRecording(() => stop(false));
      // Cancelled, left or replaced while the browser was granting the microphone: release it at once, change nothing.
      if (mine !== attempt.current) { active.discard(); return; }
      recorder.current = active;
      startedAt.current = performance.now();
      setPhase({ kind: 'recording' });
    } catch (error) {
      if (mine !== attempt.current) return;
      const kind = error instanceof RecorderError ? error.kind : 'unavailable';
      setPhase({ kind: 'failed', failure: kind === 'denied' ? 'micDenied' : kind === 'unsupported' ? 'unsupported' : 'micUnavailable' });
    }
  }

  function discardRecording() {
    recorder.current?.discard();
    recorder.current = null;
    recording.current = null;
    setHasRecording(false);
    setElapsed(0);
  }

  function cancelRecording() {
    attempt.current += 1;
    discardRecording();
    setPhase({ kind: 'idle' });
  }

  function cancelProcessing() {
    attempt.current += 1;
    abort.current?.abort();
    setPhase({ kind: 'failed', failure: 'cancelled' });
  }

  function retry() {
    if (transcript.current) void draft(false);
    else void transcribe(false);
  }

  function openAsText() {
    try {
      if (transcript.current) sessionStorage.setItem(TEXT_STORAGE_KEY, transcript.current);
    } catch {
      // Without storage «Текстовый список» opens empty.
    }
    router.push(target ? `/seller/text-input?point=${target.id}` : '/seller/text-input');
  }

  function leave() {
    if (isRecording) { setLeaving(true); return; }
    router.push(back);
  }

  function choosePoint(id: string) {
    setPointId(id || null);
    requestId.current = null;
    if (phase.kind === 'failed' && phase.failure === 'pointNotFound') setPhase({ kind: 'idle' });
  }

  if (seller.kind === 'anonymous') {
    return <Phone><Bar title={t('voice.title')} onBack={() => router.push(back)} /><LoginRequired /></Phone>;
  }

  const textHref = target ? `/seller/text-input?point=${target.id}` : '/seller/text-input';
  const manualHref = target ? `/seller?new=1&at=${target.id}` : '/seller?new=1';
  const processing = phase.kind === 'transcribing' || phase.kind === 'drafting';
  const locked = isRecording || processing;
  const failure = phase.kind === 'failed' ? phase.failure : null;

  return (
    <Phone>
      <Bar title={t('voice.title')} onBack={leave} />
      <main className={`body ${frame.list}`} data-testid="voice-input">
        <p className="c c2">{t('voice.hint')}</p>
        {noPoint ? (
          <div className={`banner soft ${frame.confirmCard}`} role="status" data-testid="voice-point-required">
            <p className={`ts ${frame.sourceTitle}`}>{t('textInput.pointRequiredTitle')}</p>
            <p className={frame.cap}>{t('textInput.pointRequiredText')}</p>
            <Link className={`btn btn-p sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href="/seller/points">
              <Ic name="plus" className="sm" />{t('textInput.createPoint')}
            </Link>
          </div>
        ) : seller.kind === 'ready' && (
          <div className={`card ${frame.confirmCard}`} data-testid="voice-target">
            {locations.length > 1 ? (
              <div className="fld">
                <label htmlFor="seller-voice-input-point">{t('textInput.target')}</label>
                <select id="seller-voice-input-point" className="inp" value={pointId ?? ''} onChange={(event) => choosePoint(event.target.value)} disabled={locked}>
                  <option value="">{t('textInput.choosePoint')}</option>
                  {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </div>
            ) : <p className={frame.cap}>{t('textInput.target')}</p>}
            {target && <p className="t" data-testid="voice-target-name"><b style={{ fontWeight: 500 }}>{target.name}</b> · {target.addressText}</p>}
          </div>
        )}

        <section className={styles.stage} data-testid="voice-stage" aria-label={t('voice.title')}>
          {processing ? (
            <>
              <KaidaPulseLoader className={styles.loader} decorative />
              <p className={styles.stageStatus} role="status" data-testid="voice-progress">
                {t(phase.kind === 'transcribing' ? 'voice.transcribing' : 'voice.drafting')}
              </p>
              {phase.autoStopped && <p className={styles.stageText}>{t('voice.autoStopped')}</p>}
            </>
          ) : phase.kind === 'recording' ? (
            <>
              <span className={`${styles.micBadge} ${styles.micBadgeLive}`} aria-hidden="true"><SellerIcon name="mic" size={28} /></span>
              <p className={styles.live} data-testid="voice-recording"><span className={styles.recdot} aria-hidden="true" />{t('voice.recording')}</p>
              <p className={styles.timer} role="timer" aria-label={t('voice.timerLabel', { elapsed: clock(elapsed), limit: clock(VOICE_MAX_SECONDS) })} data-testid="voice-timer">
                {clock(elapsed)} / {clock(VOICE_MAX_SECONDS)}
              </p>
            </>
          ) : (
            <>
              <span className={styles.micBadge} aria-hidden="true"><SellerIcon name="mic" size={28} /></span>
              <p className={styles.stageStatus} role="status" data-testid="voice-pre-record-info">
                {phase.kind === 'requesting' ? t('voice.requesting') : t('voice.preRecordInfo')}
              </p>
              <p className={styles.languageNote} data-testid="voice-language-hint"><SellerIcon name="alert" size={16} />{t('voice.languageHint')}</p>
            </>
          )}
        </section>

        {failure && (
          <div className={`${frame.notice} ${frame.noticeErr} ${styles.error}`} role="alert" data-testid="voice-error" data-failure={failure}>
            <p className="c" style={{ color: 'var(--ink)' }}>{t(FAILURE_TEXT[failure])}</p>
          </div>
        )}

        <div className={styles.actions}>
          {phase.kind === 'recording' ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={() => stop(false)} data-testid="voice-stop">
                <SellerIcon name="stop" size={20} />{t('voice.stop')}
              </button>
              <button type="button" className="btn btn-g w" onClick={cancelRecording}>{t('voice.cancel')}</button>
            </>
          ) : phase.kind === 'requesting' ? (
            <button type="button" className="btn btn-g w" onClick={cancelRecording} data-testid="voice-cancel-request">{t('voice.cancel')}</button>
          ) : processing ? (
            <button type="button" className="btn btn-g w" onClick={cancelProcessing}>{t('voice.cancel')}</button>
          ) : failure === 'parseFailed' ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={retry}>{t('voice.retryParse')}</button>
              <button type="button" className="btn btn-o w" onClick={openAsText} data-testid="voice-open-as-text">{t('voice.openAsText')}</button>
            </>
          ) : (failure === 'sttFailed' || failure === 'cancelled') && hasRecording ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={retry} data-testid="voice-retry">{t('voice.retry')}</button>
              <button type="button" className="btn btn-o w" onClick={() => void start()} disabled={!target}>{t('voice.rerecord')}</button>
            </>
          ) : failure === 'micDenied' || failure === 'unsupported' || failure === 'unavailable' ? (
            <>
              {failure === 'micDenied' && (
                <button type="button" className="btn btn-p lg w" onClick={() => void start()} disabled={!target}>{t('voice.tryAgain')}</button>
              )}
              <Link className={`btn ${failure === 'micDenied' ? 'btn-o' : 'btn-p lg'} w`} href={textHref} data-testid="voice-write-list">{t('voice.writeTextFallback')}</Link>
              <Link className="btn btn-g w" href={manualHref}>{t('source.manual')}</Link>
            </>
          ) : (
            <button type="button" className="btn btn-p lg w" onClick={() => void start()} disabled={!target || noPoint} data-testid="voice-start">
              <SellerIcon name="mic" size={20} />
              {failure === 'tooShort' || failure === 'noSpeech' || failure === 'sttFailed' || failure === 'micUnavailable'
                ? t(failure === 'micUnavailable' ? 'voice.retry' : 'voice.rerecord') : t('voice.start')}
            </button>
          )}
        </div>
      </main>
      {leaving && (
        <Sheet title={t('voice.leaveTitle')} role="alertdialog" onClose={() => setLeaving(false)} closeButton={false}>
          <p className="c c2">{t('voice.leaveText')}</p>
          <div className={styles.leaveActions}>
            <button type="button" className="btn btn-p lg w" data-autofocus onClick={() => setLeaving(false)}>{t('voice.leaveStay')}</button>
            <button type="button" className="btn btn-o w" onClick={() => { setLeaving(false); cancelRecording(); router.push(back); }}>
              {t('voice.leaveConfirm')}
            </button>
          </div>
        </Sheet>
      )}
    </Phone>
  );
}
