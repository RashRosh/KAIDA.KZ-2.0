'use client';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import type { MessageKey } from '@/i18n/messages';
import type { ReportEvidence as Evidence } from '@/modules/moderation/contracts/report.contract';
import { PROBLEM_REASONS, type ProblemReason, type SubmitVisitOutcome, type VisitOutcomeResult } from '@/modules/moderation/contracts/visit-outcome.contract';
import { photoUrl } from '@/modules/media/contracts/photo.contract';
import { formatAmount } from '../../../_components/format-amount';
import { BuyerScreen } from '../../_ui/buyer-ui';
import { readVisitSignal } from '../../_ui/offer-details';
import { SearchIcon } from '../../_ui/SearchIcon';
import styles from '../../_ui/offer.module.css';

type ProblemPayload = Extract<SubmitVisitOutcome, { outcome: 'problem' }>;
const MAX_TEXT = 300;

// CJM 24.11 #2 · «Есть проблема» on the B12–B14 source: card summary, reason rows, comment, privacy note, result.
function Summary({ evidence }: { evidence: Evidence }) {
  const point = evidence.points.find((p) => p.offerId === evidence.offerId) ?? evidence.points[0];
  const photo = evidence.photoIds[0];
  return (
    <div className={`${styles.card} ${styles.summary}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- immutable local seller photo */}
      {photo ? <img className={styles.thumb} src={photoUrl(photo, 'thumb')} alt="" /> : <span className={styles.thumb} aria-hidden="true" />}
      <div>
        <p className={styles.label}>{evidence.title}</p>
        {point && <p className={styles.caption}>
          {point.amount !== null && <span className={styles.nowrap}>{formatAmount(point.amount)}&nbsp;₸{point.basis && <> /&nbsp;{point.basis.replaceAll(' ', ' ')}</>}</span>}
          {point.amount !== null && ' · '}{point.name}
        </p>}
      </div>
    </div>
  );
}

export function BuyerReportFlow({offerId,onClose}:{offerId:string;onClose:()=>void}) {
  const {t,locale}=useI18n();
  const [step,setStep]=useState<'reason'|'comment'|'sent'>('reason');
  const [duplicate,setDuplicate]=useState(false);
  const [isVerified,setIsVerified]=useState(true);
  const [context,setContext]=useState<Evidence|null>(null),[reason,setReason]=useState<ProblemReason|null>(null);
  const [text,setText]=useState(''),[photoId,setPhotoId]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState<MessageKey|''>(''),[attempt,setAttempt]=useState(0);
  const pending=useRef(false),alive=useRef(true),lastRequest=useRef<ProblemPayload|null>(null),heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    void(async()=>{
      try {
        const response=await fetch(`/api/offers/${offerId}/report-context?locale=${locale}`,{cache:'no-store',signal:controller.signal});
        if(!response.ok) throw Error('context');
        const result=await response.json() as {evidence:Evidence};
        if(!controller.signal.aborted) setContext(result.evidence);
      } catch {if(!controller.signal.aborted) setError('report.loadError');}
    })();return()=>controller.abort();
  },[offerId,locale,attempt]);
  useEffect(()=>{heading.current?.focus();},[step]);

  function choose(next:ProblemReason) {
    if(!context || pending.current) return;
    setReason(next);setError('');
    if(next==='photo_mismatch' && context.photoIds.length===1) setPhotoId(context.photoIds[0]!);
    else if(next!=='photo_mismatch' || context.photoIds.length===0) setPhotoId(null);
    setStep('comment');
  }
  async function send() {
    if(!context || !reason || pending.current) return;
    const needsPhoto=reason==='photo_mismatch' && context.photoIds.length>0;
    if(needsPhoto && (!photoId || !context.photoIds.includes(photoId))) {setError('report.choosePhoto');return;}
    const fields={
      outcome:'problem' as const,
      version:context.version,
      locale:context.locale,
      hasVisitSignal:readVisitSignal(offerId),
      reason,
      text:text.trim(),
      photoId:needsPhoto?photoId:null,
    };
    const previous=lastRequest.current;
    const input:ProblemPayload={...fields,submissionId:previous && JSON.stringify({...previous,submissionId:undefined})===JSON.stringify({...fields,submissionId:undefined})?previous.submissionId:crypto.randomUUID()};
    lastRequest.current=input;pending.current=true;setBusy(true);setError('');
    try {
      const response=await fetch(`/api/offers/${offerId}/visit-outcome`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),cache:'no-store'});
      const result=await response.json() as Partial<VisitOutcomeResult> & {error?:{code:string}};
      if(!alive.current) return;
      if(result.error?.code==='STALE_CONTEXT') {setError('report.stale');setAttempt(v=>v+1);return;}
      if(result.error?.code==='REPORT_QUOTA') {setError('report.quota');return;}
      if(result.error?.code==='INVALID_PHOTO') {setError('report.choosePhoto');setAttempt(v=>v+1);return;}
      if(!response.ok || !result.id) throw Error('send');
      setDuplicate(result.duplicate===true);setIsVerified(result.isVerified===true);setStep('sent');
    }catch{if(alive.current) setError('outcome.problemError');}
    finally{pending.current=false;if(alive.current) setBusy(false);}
  }
  const photoStep=step==='comment' && reason==='photo_mismatch' && (context?.photoIds.length ?? 0)>1;
  const noPhotoNote=step==='comment' && reason==='photo_mismatch' && (context?.photoIds.length ?? 0)===0;
  const title=t(step==='sent'?'outcome.problemTitle':step==='reason'?'outcome.problemTitle':photoStep?'report.whichPhoto':'report.commentTitle');
  const top=(
    <header className={`${styles.tokens} ${styles.top}`}>
      {step!=='sent' && <button type="button" className={styles.iconButton} aria-label={t('outcome.back')} disabled={busy}
        onClick={()=>{if(step==='comment'){setStep('reason');setError('');}else onClose();}}><SearchIcon name="left" /></button>}
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
    </header>
  );
  const errorBlock=error && (
    <div id="report-error" role="alert" className={styles.errorNotice}>
      <div><SearchIcon name="alert" /><p>{t(error)}</p></div>
      {error==='report.loadError' && <button type="button" className={styles.secondary} onClick={()=>{setError('');setAttempt(v=>v+1);}}><SearchIcon name="refresh" />{t('report.retry')}</button>}
    </div>
  );
  return (
    <BuyerScreen section="search" className={styles.screen} nav={false} top={top}>
      <main className={`body np ${styles.body}`}>
        <div className={`${styles.tokens} ${styles.details}`}>
          {step==='sent' ? (
            <div className={styles.empty} role="status">
              <svg viewBox="0 0 240 180" aria-hidden="true"><circle cx="120" cy="90" r="58" fill="#efc7ff" /><circle cx="120" cy="90" r="40" fill="#9900cc" /><path d="M100 90l14 14 26-30" fill="none" stroke="#fdfbff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <h2>{t('outcome.problemSent')}</h2>
              <p>{t('report.thanks')}</p>
              {duplicate && <p>{t('report.duplicate')}</p>}
              {!isVerified && <p data-testid="outcome-guest-note">{t('outcome.guestNote')}</p>}
            </div>
          ) : !context ? (
            <>
              {errorBlock}
              <div aria-hidden="true" className={styles.section}>
                <span className={styles.skeleton} style={{ height: 88 }} />
                <span className={styles.skeleton} style={{ height: 24, width: '40%' }} />
                <span className={styles.skeleton} style={{ height: 240 }} />
              </div>
            </>
          ) : step==='reason' ? (
            <>
              <Summary evidence={context} />
              <h2 className={styles.subhead}>{t('outcome.whatHappened')}</h2>
              <div className={styles.rows}>
                {PROBLEM_REASONS.map(r=><button key={r} type="button" className={styles.row} data-reason={r} onClick={()=>choose(r)}><span>{t(`report.reason.${r}`)}</span><SearchIcon name="right" /></button>)}
              </div>
              <p className={styles.caption}>{t('report.private')}</p>
              {errorBlock}
            </>
          ) : (
            <>
              {errorBlock}
              <div className={styles.notePlain}><SearchIcon name="check" /><p>{t('outcome.reasonPrefix')} <b>{reason && t(`report.reason.${reason}`)}</b></p></div>
              {noPhotoNote && <p className={styles.caption} data-testid="outcome-no-photo-note">{t('outcome.noPhotoNote')}</p>}
              {photoStep && <div className={styles.photoPick} role="group" aria-label={t('report.whichPhoto')}>{context.photoIds.map((id,i)=>(
                <button key={id} type="button" aria-pressed={photoId===id} onClick={()=>{setPhotoId(id);setError('');}}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- immutable local seller photo */}
                  <img src={photoUrl(id,'thumb')} alt={t('report.photo',{n:i+1})}/>
                  {photoId===id && <span className={styles.pickBadge}><SearchIcon name="check" />{t('outcome.thisPhoto')}</span>}
                </button>
              ))}</div>}
              <div className={styles.field}>
                <label className={styles.label} htmlFor="report-comment">{t('report.optionalComment')}</label>
                <textarea id="report-comment" className={styles.textarea} value={text} maxLength={MAX_TEXT} onChange={e=>setText(e.target.value)} disabled={busy} aria-describedby={error?'report-hint report-privacy report-error':'report-hint report-privacy'}/>
                <div className={styles.hintRow}><span id="report-hint">{t('report.noPersonalData')}</span><span>{text.length}&nbsp;/&nbsp;{MAX_TEXT}</span></div>
              </div>
              <div id="report-privacy" className={styles.notePlain}><SearchIcon name="alert" /><p>{t('report.private')}</p></div>
            </>
          )}
        </div>
      </main>
      {step==='comment' && <div className={`${styles.tokens} ${styles.sticky}`}><button type="button" className={styles.primary} disabled={busy || !context} onClick={()=>void send()}>{t(busy?'report.sending':'outcome.sendProblem')}</button></div>}
      {step==='sent' && <div className={`${styles.tokens} ${styles.sticky}`}><button type="button" className={styles.primary} onClick={onClose}>{t('report.backToCard')}</button></div>}
    </BuyerScreen>
  );
}
