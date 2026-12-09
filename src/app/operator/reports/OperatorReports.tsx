'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { OperatorReport, ReportPage, ReportReason, ResolveReport } from '@/modules/moderation/contracts/report.contract';
import { REMOVAL_REASONS, type RemovalReason } from '@/modules/moderation/contracts/moderation.contract';
import { RatingFlags } from './RatingFlags';
import { ReportEvidence } from '../../_components/ReportEvidence';
import { Bar, Phone, Radio, SkeletonRows } from '../../seller/_kaida/ui';
import '../../_components/report.css';

const REASONS:Record<ReportReason,string>={
  out_of_stock:'Товара не было',
  price_mismatch:'Цена другая',
  photo_mismatch:'Не как на фото',
  point_closed:'Точка закрыта',
  description_wrong:'Неверное описание',
  other:'Другое',
};
const REMOVALS:Record<RemovalReason,string>={prohibited_item:'Товар нельзя размещать',photo_mismatch:'Фото не соответствует товару',contacts_or_ads:'Контакты или реклама',other:'Другое'};
const OUTCOMES:Record<ResolveReport['disposition'],string>={removed:'Карточка снята',already_removed:'Карточка уже была снята',returned:'Карточка возвращена',no_action:'Без снятия карточки'};
const DECISIONS:Record<ResolveReport['disposition'],string>={removed:'Снять карточку',already_removed:'Уже снята · закрыть жалобу',returned:'Вернуть карточку',no_action:'Без снятия'};
const CONSEQUENCES:Record<ResolveReport['disposition'],string>={
  removed:'Жалоба подтвердилась. Карточка уйдёт с витрины во всех точках, продавец увидит причину.',
  already_removed:'Карточка уже не на витрине. Жалоба закроется.',
  returned:'Карточка вернётся на витрину. Нужно обоснование.',
  no_action:'Жалоба не подтвердилась, карточка остаётся. Нужно обоснование.',
};
function cardState(report:OperatorReport){return report.current?.removal?'Снята оператором':report.current?.available?'На витрине':'Недоступна покупателям';}
function laterEvent(report:OperatorReport){return report.laterCardEvent && <p className="c">{report.laterCardEvent.kind==='returned'?'Позднее возвращена оператором':'Позднее опубликована продавцом'} · {time(report.laterCardEvent.at)}</p>;}
function ratingText(report:OperatorReport){
  if(report.rating.excluded) return 'не учитывается — исключена оператором';
  const reply=report.sellerReply?.kind;
  if(reply==='fixed') return 'учитывается — продавец признал и исправил';
  if(reply==='disagree'){
    if(report.disposition==='removed'||report.disposition==='already_removed') return 'учитывается — жалоба подтвердилась';
    if(!report.rating.visitSignal) return 'не учитывается — продавец не согласен, а у покупателя не было маршрута или звонка';
    if(!report.closedAt) return 'не учитывается, пока вы не примете решение';
    return 'не учитывается — жалоба не подтвердилась';
  }
  return 'учтётся, если продавец не ответит за 72 часа';
}
const time=(v:string)=>new Intl.DateTimeFormat('ru-KZ',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(v));

export function OperatorReports() {
  const router=useRouter();
  const [tab,setTab]=useState<'open'|'closed'|'rating'>('open'),[page,setPage]=useState<ReportPage|null>(null),[report,setReport]=useState<OperatorReport|null>(null);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0),[loading,setLoading]=useState(true);
  const [mode,setMode]=useState<ResolveReport['disposition']|'exclude'|null>(null),[reason,setReason]=useState<RemovalReason|null>(null),[comment,setComment]=useState(''),[rationale,setRationale]=useState('');
  const pending=useRef(false),alive=useRef(true),heading=useRef<HTMLDivElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    if(tab==='rating') return ()=>controller.abort();
    void(async()=>{setLoading(true);try{
      const response=await fetch(`/api/operator/reports?state=${tab}`,{cache:'no-store',signal:controller.signal});
      if(!response.ok) throw Error('list');const data=await response.json() as ReportPage;
      if(!controller.signal.aborted){setPage(data);setError('');}
    }catch{if(!controller.signal.aborted)setError('Не удалось открыть жалобы. Повторите.');}finally{if(!controller.signal.aborted)setLoading(false);}})();
    return()=>controller.abort();
  },[tab,attempt]);
  useEffect(()=>{heading.current?.focus();},[report?.id,mode]);
  async function open(id:string) {
    if(pending.current)return;pending.current=true;setBusy(true);setError('');
    try {const response=await fetch(`/api/operator/reports/${id}`,{cache:'no-store'});if(!response.ok)throw Error('read');
      const data=await response.json() as {report:OperatorReport};if(alive.current){setReport(data.report);setMode(null);}
    }catch{if(alive.current)setError('Не удалось открыть жалобу. Повторите.');}finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  async function more() {
    if(!page || pending.current)return;pending.current=true;setBusy(true);
    try{const response=await fetch(`/api/operator/reports?state=${tab}&offset=${page.rows.length}`,{cache:'no-store'});if(!response.ok)throw Error('list');const data=await response.json() as ReportPage;
      if(alive.current)setPage({...data,rows:[...page.rows,...data.rows]});
    }catch{if(alive.current)setError('Не удалось загрузить жалобы. Повторите.');}finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  async function exclude() {
    if(!report || pending.current)return;
    if(!rationale.trim()){setError('Укажите причину.');return;}
    pending.current=true;setBusy(true);setError('');
    try{
      const response=await fetch(`/api/operator/reports/${report.id}/rating-exclusion`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rationale}),cache:'no-store'});
      const data=await response.json() as {report?:OperatorReport};
      if(!alive.current)return;
      if(!response.ok || !data.report)throw Error('exclude');setReport(data.report);setMode(null);
    }catch{if(alive.current)setError('Не удалось записать решение. Повторите действие.');}finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  async function decide() {
    if(mode==='exclude'){await exclude();return;}
    if(!report?.current || !mode || pending.current)return;
    if(mode==='removed' && !reason){setError('Выберите причину снятия.');return;}
    if(['returned','no_action'].includes(mode) && !rationale.trim()){setError('Укажите обоснование решения.');return;}
    const input:ResolveReport={token:report.current.token,disposition:mode,reason:mode==='removed'?reason:null,sellerComment:mode==='removed'?comment:'',rationale};
    pending.current=true;setBusy(true);setError('');
    try{
      const response=await fetch(`/api/operator/reports/${report.id}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),cache:'no-store'});
      const data=await response.json() as {report?:OperatorReport;error?:{code:string}};
      if(!alive.current)return;
      if(response.status===409){setError('Карточка или решение уже изменились. Обновите жалобу и проверьте данные.');return;}
      if(!response.ok || !data.report)throw Error('resolve');setReport(data.report);setMode(null);setAttempt(v=>v+1);
    }catch{if(alive.current)setError('Не удалось записать решение. Повторите действие.');}finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  function back(){setError('');if(mode)setMode(null);else setReport(null);}
  function choose(next:ResolveReport['disposition']|'exclude'|null){setMode(next);setReason(null);setComment('');setRationale('');setError('');}
  const disputed=report?.sellerReply?.kind==='disagree';
  const changed=!!report?.current && report.current.evidence.version!==report.evidence.version;
  const point=report?.evidence.points.find(p=>p.offerId===report.evidence.offerId);
  const options:ResolveReport['disposition'][]=report?.current?.removal?['already_removed','returned','no_action']:['removed','no_action'];
  function consequence(o:ResolveReport['disposition']){
    const counts=o==='removed'||o==='already_removed';
    const rating=report?.rating.countable && !report.rating.excluded && disputed && report.rating.visitSignal?(counts?' Жалоба учтётся в рейтинге.':' Жалоба не учтётся в рейтинге.'):'';
    return CONSEQUENCES[o]+rating;
  }
  return <Phone><div className="report-flow" style={{display:'contents'}}>
    <div ref={heading} tabIndex={-1}><Bar title={report?'Жалоба':'Жалобы'} onBack={report?back:()=>router.push('/operator')} backDisabled={busy}/></div>
    <main className="body" style={{gap:14}}>
      {!report?<>
        <div className="tabs"><button type="button" className="btn btn-g" aria-pressed={tab==='open'} onClick={()=>{setPage(null);setTab('open');}}>Открытые · {page?.openCount ?? '…'}</button><button type="button" className="btn btn-g" aria-pressed={tab==='closed'} onClick={()=>{setPage(null);setTab('closed');}}>Закрытые</button><button type="button" className="btn btn-g" aria-pressed={tab==='rating'} onClick={()=>setTab('rating')} data-testid="operator-rating-tab">Рейтинг</button></div>
        {tab==='rating'?<RatingFlags/>:<>
        <p className="c">{tab==='open'?'Сначала споры продавцов, затем самые ранние':'Сначала самые ранние'}</p>
        {loading?<SkeletonRows/>:page?.rows.length===0?<p className="t">Жалоб нет</p>:page?.rows.map(row=><article key={row.id} className="report-panel">
          <span className="c">{row.closedAt?'Закрыта':'Открыта'} · {time(row.at)}</span>
          {!row.isVerified && <span className="report-unverified" data-testid="report-unverified-badge">Без входа · только на проверку</span>}
          {row.disputed && <span className="report-unverified report-disputed" data-testid="report-disputed-badge">Спор продавца</span>}
          <ReportEvidence evidence={row.evidence} reportId={row.id} compact/>
          <b>{REASONS[row.reason]}</b>{row.disposition && <p>{OUTCOMES[row.disposition]}</p>}
          <button type="button" className="btn btn-o w" disabled={busy} onClick={()=>void open(row.id)}>Рассмотреть</button>
        </article>)}
        {page?.hasMore && <button type="button" className="btn btn-o w" disabled={busy} onClick={()=>void more()}>Показать ещё</button>}
        </>}
      </>:<>
        <section className="report-panel" aria-label="Суть жалобы" data-testid="report-summary">
          <div className="report-chips"><span className="report-unverified">{report.closedAt?'Закрыта':'Открыта'} · {time(report.at)}</span>
            {disputed && <span className="report-unverified report-disputed" data-testid="report-disputed-badge">Спор продавца</span>}
            {!report.isVerified && <span className="report-unverified" data-testid="report-unverified-badge">Без входа · только на проверку</span>}</div>
          <h2 className="h2">{REASONS[report.reason]}</h2>
          <p className="c">{report.evidence.title}{point && <> · {point.name}</>}</p>
          {report.photoId && <p className="c">Спорное фото: {report.evidence.photoIds.indexOf(report.photoId)+1}</p>}
          {report.rating.countable && <div className="report-rating" data-testid="report-rating"><p className="t"><b>Рейтинг:</b> {ratingText(report)}</p>
            {!report.rating.excluded && mode!=='exclude' && <button type="button" className="btn btn-g report-link" disabled={busy} onClick={()=>choose('exclude')} data-testid="report-exclude">Не учитывать в рейтинге</button>}</div>}
        </section>
        {report.closedAt && <section className="report-panel" aria-label="Исторический итог"><h2 className="h2">{OUTCOMES[report.disposition!]}</h2><p className="c">Итог рассмотрения на {time(report.closedAt)}</p>{report.rationale && <p className="t">{report.rationale}</p>}<p className="c">Возврат или повторная публикация не открывают жалобу заново.</p></section>}
        <section className="report-panel" aria-label="Позиции сторон">
          <h2 className="h3">Что говорят стороны</h2>
          <section className="report-quote" aria-label="Сообщение покупателя"><p className="c">Покупатель · {time(report.at)}</p><p className="t">{report.text || 'Без комментария'}</p><p className="c">Продавец этого не видит</p></section>
          {report.sellerReply?<section className="report-quote" aria-label="Ответ продавца" data-testid="report-seller-reply"><p className="c">Продавец · {time(report.sellerReply.at)}</p><p className="t"><b>{report.sellerReply.kind==='fixed'?'Исправил карточку':'Не согласен'}</b></p>{report.sellerReply.comment && <p className="t">{report.sellerReply.comment}</p>}</section>
            :<section className="report-quote" aria-label="Ответ продавца"><p className="c">Продавец</p><p className="t">Не ответил</p></section>}
        </section>
        {changed?<><p className="report-privacy">Карточка изменена после жалобы. Сравните сохранённые и текущие данные.</p><div className="report-compare">
          <section className="report-panel" aria-label="При отправке"><b>При отправке · {time(report.at)}</b><ReportEvidence evidence={report.evidence} reportId={report.id}/></section>
          <section className="report-panel" aria-label="Сейчас"><b>Сейчас</b><ReportEvidence evidence={report.current!.evidence}/><p className="c">{cardState(report)}</p>{laterEvent(report)}</section>
        </div></>:<section className="report-panel" aria-label="Карточка"><b>Карточка</b><ReportEvidence evidence={report.current?.evidence ?? report.evidence} reportId={report.current?undefined:report.id}/>
          <p className="c">{report.current?`${cardState(report)} · не менялась после жалобы`:'Текущие данные недоступны. Обновите.'}</p>{laterEvent(report)}</section>}
        {mode==='exclude' && <section className="report-panel" aria-label="Подтверждение решения">
          <h2 className="h3">Не учитывать в рейтинге</h2>
          <label htmlFor="report-rating-rationale">Причина · только для оператора</label><textarea id="report-rating-rationale" maxLength={300} value={rationale} onChange={e=>setRationale(e.target.value)} disabled={busy}/><p className="c">Решение записывается в журнал и не отменяется.</p>
          <button type="button" className="btn btn-g report-link" disabled={busy} onClick={()=>choose(null)}>Отмена</button>
        </section>}
        {!report.closedAt && report.current && mode!=='exclude' && <section className="report-panel" aria-label="Решение">
          <h2 className="h3">Решение</h2>
          {options.map(o=><div key={o}><label className="report-option"><input type="radio" className="cbx" name="report-decision" checked={mode===o} onChange={()=>choose(o)} disabled={busy}/><Radio on={mode===o}/><span><b>{DECISIONS[o]}</b><span className="c">{consequence(o)}</span></span></label>
            {mode===o && <div className="report-option-body">{o==='removed'?<>
              <p className="t">Причина снятия</p>
              {REMOVAL_REASONS.map(r=><label key={r} className="li" style={{minHeight:48,position:'relative'}}><input type="radio" className="cbx" name="report-removal" checked={reason===r} onChange={()=>setReason(r)}/><Radio on={reason===r}/><span>{REMOVALS[r]}</span></label>)}
              <label htmlFor="seller-report-comment">Отдельный комментарий продавцу · необязательно</label><textarea id="seller-report-comment" maxLength={300} value={comment} onChange={e=>setComment(e.target.value)} disabled={busy}/>
              <p className="c">Не включайте данные покупателя.</p>
            </>:<><label htmlFor="report-rationale">Обоснование · только для оператора{o==='already_removed'?' · необязательно':''}</label><textarea id="report-rationale" maxLength={300} value={rationale} onChange={e=>setRationale(e.target.value)} disabled={busy}/></>}</div>}
          </div>)}
        </section>}
        {report.closedAt && <Link className="btn btn-o w" href={`/operator?card=${report.evidence.cardId}`}>Открыть текущую карточку</Link>}
        <button type="button" className="btn btn-g w" disabled={busy} onClick={()=>void open(report.id)}>Обновить жалобу</button>
      </>}
      {error && <p role="alert" className="emsg">{error}</p>}
      {!report && error && <button type="button" className="btn btn-o" onClick={()=>setAttempt(v=>v+1)}>Повторить</button>}
    </main>
    {report && mode==='exclude' && <footer className="foot"><button type="button" className="btn btn-p w" disabled={busy} onClick={()=>void decide()} data-testid="report-exclude-confirm">Не учитывать и записать</button></footer>}
    {report && mode!=='exclude' && !report.closedAt && report.current && <footer className="foot">
      <button type="button" className={`btn ${mode==='removed'?'btn-d':'btn-p'} w`} disabled={busy || !mode} onClick={()=>void decide()}>{!mode?'Выберите решение':mode==='removed'?'Снять карточку и закрыть жалобу':'Подтвердить и закрыть жалобу'}</button>
    </footer>}
  </div></Phone>;
}
