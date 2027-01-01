'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import type { MessageKey } from '../../../i18n/keys';
import { MAX_PHOTOS, PHOTO_FIELD } from '../../../modules/seller-photo-input/contracts/seller-photo-input.contract';
import type { SellerTextInputResponse } from '../../../modules/seller-text-input/contracts/seller-text-input.contract';
import type { SellerView } from '../../../modules/sellers/contracts/seller.contract';
import { KaidaPulseLoader } from '../../(buyer)/_ui/KaidaPulseLoader';
import { clientRequestId } from '../../_components/client-request-id';
import { Bar, Ic, LoginRequired, Phone, Sheet } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import { safeSellerBack } from './input-hub';
import { forgetPhotos, rememberPhotos } from './photo-memory';
import { PhotoPrepareError, preparePhoto, safeBlobUrl } from './photo-prepare';
import { storeTextInputReview } from './SellerTextInput';
import styles from './photo-input.module.css';

// The field of «Текстовый список» (seller-ai-text-input): «Открыть как текст» puts the recognised text there.
const TEXT_STORAGE_KEY = 'kaida:text-input-text';
// Longer than the largest server-side recognition (180 s) and parser (180 s) timeouts.
const CLIENT_WAIT_MS = 200_000;
const ACCEPT = 'image/jpeg,image/png,image/webp';

type Failure = 'noText' | 'extractFailed' | 'parseFailed' | 'unavailable' | 'rejected' | 'cancelled' | 'pointNotFound';
type FileNote = 'tooMany' | 'badFile' | 'tooLarge';

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'drafting' }
  | { kind: 'failed'; failure: Failure };

type SelectedPhoto = { id: number; name: string; blob: Blob; viewBlob: Blob; url: string };
type FailedPhotoFile = { id: number; name: string; reason: 'badFile' | 'tooLarge' };

type SellerState = { kind: 'loading' } | { kind: 'anonymous' } | { kind: 'error' } | { kind: 'ready'; seller: SellerView | null };

const FAILURE_TEXT: Record<Failure, MessageKey> = {
  noText: 'photo.noText',
  extractFailed: 'photo.extractFailed',
  parseFailed: 'photo.parseFailed',
  unavailable: 'photo.unavailable',
  rejected: 'photo.rejected',
  cancelled: 'photo.cancelled',
  pointNotFound: 'textInput.pointNotFound',
};

const NOTE_TEXT: Record<FileNote, MessageKey> = { tooMany: 'photo.tooMany', badFile: 'photo.badFile', tooLarge: 'photo.tooLarge' };

function extractionFailure(code: string | undefined): Failure {
  if (code === 'PHOTO_INPUT_NO_TEXT') return 'noText';
  if (code === 'PHOTO_INPUT_UNAVAILABLE') return 'unavailable';
  if (code === 'PHOTO_INPUT_BAD_IMAGE' || code === 'PHOTO_INPUT_TOO_LARGE' || code === 'PHOTO_INPUT_TOO_MANY_PHOTOS' || code === 'PHOTO_INPUT_EMPTY') {
    return 'rejected';
  }
  return 'extractFailed';
}

export function SellerPhotoInputScreen() {
  const { locale, t } = useSellerI18n();
  const router = useRouter();
  const params = useSearchParams();
  const requestedPoint = params.get('point') ?? params.get('at');
  const back = safeSellerBack(params.get('back'), '/seller');
  const [seller, setSeller] = useState<SellerState>({ kind: 'loading' });
  const [pointId, setPointId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [failedFiles, setFailedFiles] = useState<FailedPhotoFile[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [note, setNote] = useState<FileNote | null>(null);
  const [leaving, setLeaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacingSlotId = useRef<number | null>(null);
  const replacingFailedId = useRef<number | null>(null);
  const photosRef = useRef<SelectedPhoto[]>([]);
  const nextId = useRef(1);
  const transcript = useRef<string | null>(null);
  // One id per recognised text and point: a retry of the drafting step never creates the same drafts twice.
  const requestId = useRef<string | null>(null);
  // Every attempt gets a number; a late answer of a cancelled, replaced or left attempt is ignored.
  const attempt = useRef(0);
  const mounted = useRef(false);
  // Every photo preparation gets its own number too: a newer one, a confirmed leave or unmount drops an older one.
  const prepAttempt = useRef(0);
  const preparingRef = useRef(false);
  const abort = useRef<AbortController | null>(null);

  // Checked before and after every await: the screen is still open and this attempt is still the latest.
  const current = useCallback((mine: number) => mounted.current && mine === attempt.current, []);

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

  // Leaving the screen drops any request in flight and the preview URLs; the photos stay only if drafts opened.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      attempt.current += 1;
      abort.current?.abort();
      for (const photo of photosRef.current) URL.revokeObjectURL(photo.url);
      photosRef.current = [];
    };
  }, []);

  const processing = phase.kind === 'reading' || phase.kind === 'drafting';
  const hasPhotos = photos.length > 0;
  useEffect(() => {
    if (!hasPhotos && !processing) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasPhotos, processing]);

  const locations = seller.kind === 'ready' ? seller.seller?.locations ?? [] : [];
  const noPoint = seller.kind === 'ready' && locations.length === 0;
  const target = locations.find((location) => location.id === pointId) ?? null;

  function replacePhotos(next: SelectedPhoto[]) {
    photosRef.current = next;
    setPhotos(next);
    // A changed selection is a new attempt: no stale failure, transcript, request id or late answer.
    attempt.current += 1;
    transcript.current = null;
    requestId.current = null;
    setPhase((value) => (value.kind === 'failed' && value.failure === 'pointNotFound' ? value : { kind: 'idle' }));
  }

  async function addFiles(list: FileList | null) {
    const files = [...(list ?? [])];
    if (fileInput.current) fileInput.current.value = '';
    if (files.length === 0) return;
    const room = MAX_PHOTOS - photosRef.current.length;
    let nextNote: FileNote | null = files.length > room ? 'tooMany' : null;
    const prep = ++prepAttempt.current;
    const live = () => mounted.current && prep === prepAttempt.current;
    // While photos are prepared, retry, open as text and submit are blocked. The old text and request id stay until
    // a photo is really added (replacePhotos below): a file that cannot be used leaves the selection and its text.
    preparingRef.current = true;
    setPreparing(true);
    const added: SelectedPhoto[] = [];
    const failed: FailedPhotoFile[] = [];
    let committed = false;
    try {
      for (const file of files.slice(0, Math.max(0, room))) {
        try {
          const prepared = await preparePhoto(file);
          if (!live()) return;
          added.push({
            id: nextId.current++,
            name: file.name || `photo-${nextId.current}`,
            blob: prepared.blob,
            viewBlob: prepared.viewBlob,
            url: URL.createObjectURL(prepared.previewBlob),
          });
        } catch (error) {
          if (!live()) return;
          const reason = error instanceof PhotoPrepareError && error.kind === 'tooLarge' ? 'tooLarge' : 'badFile';
          nextNote ??= reason;
          failed.push({ id: nextId.current++, name: file.name || 'photo', reason });
        }
      }
      committed = true;
    } finally {
      if (live()) {
        preparingRef.current = false;
        setPreparing(false);
      }
      // Left, cancelled or replaced while photos were being prepared: none of these previews may outlive it.
      if (!committed) for (const photo of added) URL.revokeObjectURL(photo.url);
    }
    setNote(nextNote);
    if (failed.length > 0) setFailedFiles((prev) => [...prev, ...failed]);
    else if (added.length > 0) setFailedFiles([]);
    if (added.length > 0) replacePhotos([...photosRef.current, ...added].slice(0, MAX_PHOTOS));
  }

  async function replaceSingleFile(list: FileList | null) {
    const file = list?.[0];
    if (replaceInput.current) replaceInput.current.value = '';
    const slotId = replacingSlotId.current;
    const failedId = replacingFailedId.current;
    replacingSlotId.current = null;
    replacingFailedId.current = null;
    if (!file) return;
    const prep = ++prepAttempt.current;
    const live = () => mounted.current && prep === prepAttempt.current;
    preparingRef.current = true;
    setPreparing(true);
    try {
      const prepared = await preparePhoto(file);
      if (!live()) return;
      const replacement: SelectedPhoto = {
        id: nextId.current++,
        name: file.name || `photo-${nextId.current}`,
        blob: prepared.blob,
        viewBlob: prepared.viewBlob,
        url: URL.createObjectURL(prepared.previewBlob),
      };
      setNote(null);
      if (failedId !== null) {
        setFailedFiles((prev) => prev.filter((item) => item.id !== failedId));
        if (photosRef.current.length < MAX_PHOTOS) {
          replacePhotos([...photosRef.current, replacement].slice(0, MAX_PHOTOS));
        } else {
          URL.revokeObjectURL(replacement.url);
        }
        return;
      }
      if (slotId !== null) {
        const previous = photosRef.current.find((item) => item.id === slotId);
        if (previous) URL.revokeObjectURL(previous.url);
        replacePhotos(photosRef.current.map((item) => (item.id === slotId ? replacement : item)));
      }
    } catch (error) {
      if (!live()) return;
      const reason = error instanceof PhotoPrepareError && error.kind === 'tooLarge' ? 'tooLarge' : 'badFile';
      setNote(reason);
      setFailedFiles((prev) => [
        ...prev.filter((item) => item.id !== failedId),
        { id: nextId.current++, name: file.name || 'photo', reason },
      ]);
    } finally {
      if (live()) {
        preparingRef.current = false;
        setPreparing(false);
      }
    }
  }

  function startReplacePhoto(id: number) {
    replacingSlotId.current = id;
    replacingFailedId.current = null;
    replaceInput.current?.click();
  }

  function startReplaceFailed(failedId: number) {
    replacingSlotId.current = null;
    replacingFailedId.current = failedId;
    replaceInput.current?.click();
  }

  function removePhoto(id: number) {
    const photo = photosRef.current.find((item) => item.id === id);
    if (photo) URL.revokeObjectURL(photo.url);
    setNote(null);
    replacePhotos(photosRef.current.filter((item) => item.id !== id));
  }

  function clearPhotos() {
    for (const photo of photosRef.current) URL.revokeObjectURL(photo.url);
    setNote(null);
    setFailedFiles([]);
    replacePhotos([]);
  }

  const draft = useCallback(async () => {
    const text = transcript.current;
    // The drafts screen shows the redrawn copies; the upload bytes are not kept past the request.
    const blobs = photosRef.current.map((photo) => photo.viewBlob);
    if (!text || !target || preparingRef.current) return;
    const mine = ++attempt.current;
    const controller = new AbortController();
    abort.current = controller;
    requestId.current ??= clientRequestId();
    setPhase({ kind: 'drafting' });
    try {
      const response = await fetch('/api/seller/text-input', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, requestId: requestId.current, locationId: target.id }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CLIENT_WAIT_MS)]),
      });
      if (!current(mine)) return;
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        if (!current(mine)) return;
        if (body?.error?.code === 'TEXT_INPUT_REQUEST_CONFLICT') requestId.current = null;
        setPhase({ kind: 'failed', failure: 'parseFailed' });
        return;
      }
      const result = await response.json() as SellerTextInputResponse;
      if (!current(mine)) return;
      storeTextInputReview(result);
      rememberPhotos(result.inputId, blobs);
      router.push(`/seller/text-input/review?input=${encodeURIComponent(result.inputId)}&source=photo`);
    } catch {
      if (current(mine)) setPhase({ kind: 'failed', failure: controller.signal.aborted ? 'cancelled' : 'parseFailed' });
    }
  }, [current, router, target]);

  const extract = useCallback(async () => {
    const selected = photosRef.current;
    if (selected.length === 0 || !target || preparingRef.current) return;
    const mine = ++attempt.current;
    const controller = new AbortController();
    abort.current = controller;
    forgetPhotos();
    setPhase({ kind: 'reading' });
    const form = new FormData();
    selected.forEach((photo, index) => form.append(PHOTO_FIELD, photo.blob, `photo-${index + 1}`));
    try {
      const response = await fetch('/api/seller/photo-input/extractions', {
        method: 'POST',
        body: form,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CLIENT_WAIT_MS)]),
      });
      if (!current(mine)) return;
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        if (!current(mine)) return;
        setPhase({ kind: 'failed', failure: extractionFailure(body?.error?.code) });
        return;
      }
      const { text } = await response.json() as { text: string };
      if (!current(mine)) return;
      transcript.current = text;
      requestId.current = null;
      await draft();
    } catch {
      if (current(mine)) setPhase({ kind: 'failed', failure: controller.signal.aborted ? 'cancelled' : 'extractFailed' });
    }
  }, [current, draft, target]);

  function cancelProcessing() {
    attempt.current += 1;
    abort.current?.abort();
    setPhase({ kind: 'failed', failure: 'cancelled' });
  }

  function retry() {
    if (preparingRef.current) return;
    if (transcript.current) void draft();
    else void extract();
  }

  function chooseOther() {
    clearPhotos();
    fileInput.current?.click();
  }

  function openAsText() {
    if (preparingRef.current) return;
    try {
      if (transcript.current) sessionStorage.setItem(TEXT_STORAGE_KEY, transcript.current);
    } catch {
      // Without storage «Текстовый список» opens empty.
    }
    router.push(target ? `/seller/text-input?point=${target.id}` : '/seller/text-input');
  }

  function leave() {
    if (hasPhotos || processing || preparing) { setLeaving(true); return; }
    router.push(back);
  }

  function confirmLeave() {
    setLeaving(false);
    // Nothing that is still being prepared or sent may land after the seller chose to leave.
    prepAttempt.current += 1;
    preparingRef.current = false;
    attempt.current += 1;
    abort.current?.abort();
    clearPhotos();
    router.push(back);
  }

  function choosePoint(id: string) {
    setPointId(id || null);
    requestId.current = null;
    if (phase.kind === 'failed' && phase.failure === 'pointNotFound') setPhase({ kind: 'idle' });
  }

  if (seller.kind === 'anonymous') {
    return <Phone><Bar title={t('photo.sectionTitle')} onBack={() => router.push(back)} /><LoginRequired /></Phone>;
  }

  const textHref = target ? `/seller/text-input?point=${target.id}` : '/seller/text-input';
  const manualHref = target ? `/seller?new=1&at=${target.id}` : '/seller?new=1';
  const failure = phase.kind === 'failed' ? phase.failure : null;
  const canPick = !processing && !preparing && photos.length < MAX_PHOTOS;

  return (
    <Phone>
      <Bar title={t('photo.sectionTitle')} onBack={leave} />
      <main className={`body ${frame.list}`} data-testid="photo-input">
        <p className="c c2" data-testid="photo-review-note">{t('photo.notPublishedNote')}</p>
        {noPoint ? (
          <div className={`banner soft ${frame.confirmCard}`} role="status" data-testid="photo-point-required">
            <p className={`ts ${frame.sourceTitle}`}>{t('textInput.pointRequiredTitle')}</p>
            <p className={frame.cap}>{t('textInput.pointRequiredText')}</p>
            <Link className={`btn btn-p sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} href="/seller/points">
              <Ic name="plus" className="sm" />{t('textInput.createPoint')}
            </Link>
          </div>
        ) : seller.kind === 'ready' && (
          <div className={`card ${frame.confirmCard}`} data-testid="photo-target">
            {locations.length > 1 ? (
              <div className="fld">
                <label htmlFor="seller-photo-input-point">{t('textInput.target')}</label>
                <select id="seller-photo-input-point" className="inp" value={pointId ?? ''} onChange={(event) => choosePoint(event.target.value)} disabled={processing}>
                  <option value="">{t('textInput.choosePoint')}</option>
                  {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </div>
            ) : <p className={frame.cap}>{t('textInput.target')}</p>}
            {target && <p className="t" data-testid="photo-target-name"><b style={{ fontWeight: 500 }}>{target.name}</b> · {target.addressText}</p>}
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          tabIndex={-1}
          onChange={(event) => void addFiles(event.target.files)}
          data-testid="photo-file-input"
        />
        <input
          ref={replaceInput}
          type="file"
          accept={ACCEPT}
          hidden
          tabIndex={-1}
          onChange={(event) => void replaceSingleFile(event.target.files)}
          data-testid="photo-replace-input"
        />

        <section className={styles.stage} data-testid="photo-stage" aria-label={t('photo.sectionTitle')}>
          <h2 className="ov" data-testid="photo-section-heading" style={{ margin: 0 }}>{t('photo.sectionTitle')}</h2>
          {processing ? (
            <>
              <KaidaPulseLoader className={styles.loader} decorative />
              <p className={styles.stageStatus} role="status" data-testid="photo-progress">
                {t(phase.kind === 'reading' ? 'photo.reading' : 'photo.drafting')}
              </p>
            </>
          ) : hasPhotos ? (
            <>
              <ol className={styles.previews} data-testid="photo-previews">
                {photos.map((photo, index) => (
                  <li key={photo.id} className={styles.preview} style={{ display: 'flex', flexDirection: 'column' }}>
                    <span
                      data-testid={`photo-order-${index + 1}`}
                      style={{
                        position: 'absolute',
                        top: 6,
                        left: 6,
                        zIndex: 1,
                        padding: '2px 7px',
                        borderRadius: 'var(--radius-tag, 4px)',
                        background: 'rgba(15, 23, 42, 0.78)',
                        color: 'var(--ink-on-dark)',
                        fontSize: '0.75rem',
                        letterSpacing: 'var(--track-small)',
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {t('photo.orderNumber', { index: index + 1 })}
                    </span>
                    {/* A local object URL of the seller's own photo: next/image cannot optimise it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={safeBlobUrl(photo.url)} alt={t('photo.previewAlt', { index: index + 1, count: photos.length })} />
                    <button type="button" className={styles.remove} aria-label={t('photo.remove', { index: index + 1 })}
                      onClick={() => removePhoto(photo.id)} data-testid={`photo-remove-${index + 1}`}>
                      <span className={styles.removeChip}><SellerIcon name="close" size={16} /></span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-o sm"
                      aria-label={t('photo.replaceAria', { index: index + 1 })}
                      onClick={() => startReplacePhoto(photo.id)}
                      disabled={preparing}
                      data-testid={`photo-replace-${index + 1}`}
                      style={{
                        position: 'absolute',
                        left: 4,
                        right: 4,
                        bottom: 4,
                        minHeight: 44,
                        height: 'auto',
                        maxWidth: 'calc(100% - 8px)',
                        padding: '4px 6px',
                        fontSize: '0.75rem',
                        lineHeight: 1.2,
                        letterSpacing: 'var(--track-small)',
                        whiteSpace: 'normal',
                        overflowWrap: 'anywhere',
                        background: 'var(--bg-frost)',
                      }}
                    >
                      {t('photo.replace')}
                    </button>
                  </li>
                ))}
              </ol>
              <p className={styles.counter} data-testid="photo-count">{t('photo.count', { count: photos.length })}</p>
              {photos.length < MAX_PHOTOS && (
                <button type="button" className={`btn btn-o ${styles.pick}`} onClick={() => fileInput.current?.click()} disabled={!canPick} data-testid="photo-pick">
                  <SellerIcon name="plus" size={20} />{t('photo.pickMore')}
                </button>
              )}
            </>
          ) : (
            <>
              <span className={styles.badge} aria-hidden="true"><SellerIcon name="camera" size={28} /></span>
              <p className={styles.stageStatus} role="status">{preparing ? t('photo.preparing') : t('photo.limit')}</p>
              <p className={styles.languageNote} data-testid="photo-language-hint">{t('photo.languageHint')}</p>
              <button type="button" className={`btn btn-o ${styles.pick}`} onClick={() => fileInput.current?.click()} disabled={!canPick || !target} data-testid="photo-pick">
                <SellerIcon name="camera" size={20} />{t('photo.pick')}
              </button>
            </>
          )}
          <p className={styles.privacy} data-testid="photo-privacy"><SellerIcon name="eyeOff" size={16} />{t('photo.privacy')}</p>
        </section>

        {failedFiles.length > 0 && (
          <div className={`${frame.notice} ${frame.noticeErr} ${styles.error}`} role="alert" data-testid="photo-failed-files">
            {failedFiles.map((item) => (
              <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <p className="c" style={{ color: 'var(--ink)', fontWeight: 500 }}>{t('photo.fileFailedTitle', { name: item.name })}</p>
                <p className="c c2">{t(NOTE_TEXT[item.reason])}</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-o sm ${frame.hoursBtnSm}`}
                    onClick={() => startReplaceFailed(item.id)}
                    disabled={preparing}
                    data-testid="photo-failed-replace"
                  >
                    {t('photo.replaceFailed')}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-g sm ${frame.hoursBtnSm}`}
                    onClick={() => setFailedFiles((prev) => prev.filter((entry) => entry.id !== item.id))}
                  >
                    {t('photo.close')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {note && failedFiles.length === 0 && (
          <div className={`${frame.notice} ${frame.noticeErr} ${styles.error}`} role="alert" data-testid="photo-file-note" data-note={note}>
            <p className="c" style={{ color: 'var(--ink)' }}>{t(NOTE_TEXT[note])}</p>
          </div>
        )}

        {failure && (
          <div className={`${frame.notice} ${frame.noticeErr} ${styles.error}`} role="alert" data-testid="photo-error" data-failure={failure}>
            <p className="c" style={{ color: 'var(--ink)' }}>{t(FAILURE_TEXT[failure])}</p>
          </div>
        )}

        <div className={styles.actions}>
          {processing ? (
            <button type="button" className="btn btn-g w" onClick={cancelProcessing} data-testid="photo-cancel">{t('photo.cancel')}</button>
          ) : failure === 'parseFailed' ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={retry} disabled={preparing} data-testid="photo-retry-parse">{t('photo.retryParse')}</button>
              <button type="button" className="btn btn-o w" onClick={openAsText} disabled={preparing} data-testid="photo-open-as-text">{t('photo.openAsText')}</button>
            </>
          ) : (failure === 'extractFailed' || failure === 'cancelled') && hasPhotos ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={retry} disabled={preparing} data-testid="photo-retry">{t('photo.retry')}</button>
              <Link className="btn btn-o w" href={textHref} data-testid="photo-write-list">{t('photo.writeList')}</Link>
            </>
          ) : failure === 'noText' || failure === 'rejected' ? (
            <>
              <button type="button" className="btn btn-p lg w" onClick={chooseOther} disabled={preparing} data-testid="photo-choose-other">{t('photo.chooseOther')}</button>
              <Link className="btn btn-o w" href={textHref} data-testid="photo-write-list">{t('photo.writeList')}</Link>
            </>
          ) : failure === 'unavailable' ? (
            <>
              <Link className="btn btn-p lg w" href={textHref} data-testid="photo-write-list">{t('photo.writeList')}</Link>
              <Link className="btn btn-g w" href={manualHref}>{t('source.manual')}</Link>
            </>
          ) : (
            <button type="button" className="btn btn-p lg w" onClick={() => void extract()} disabled={!target || noPoint || !hasPhotos || preparing} data-testid="photo-submit">
              {t('photo.submit')}
            </button>
          )}
        </div>
      </main>
      {leaving && (
        <Sheet title={t('photo.leaveTitle')} role="alertdialog" onClose={() => setLeaving(false)} closeButton={false}>
          <p className="c c2">{t('photo.leaveText')}</p>
          <div className={styles.leaveActions}>
            <button type="button" className="btn btn-p lg w" data-autofocus onClick={() => setLeaving(false)}>{t('photo.leaveStay')}</button>
            <button type="button" className="btn btn-o w" onClick={confirmLeave}>{t('photo.leaveConfirm')}</button>
          </div>
        </Sheet>
      )}
    </Phone>
  );
}
