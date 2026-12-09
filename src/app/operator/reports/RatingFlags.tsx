'use client';
import { useEffect, useRef, useState } from 'react';
import type { OperatorRatingFlag, ResolveRatingFlag } from '@/modules/seller-rating/contracts/seller-rating.contract';
import { SkeletonRows } from '../../seller/_kaida/ui';

const KINDS: Record<OperatorRatingFlag['kind'], { badge: string; text: string }> = {
  burst: { badge: 'Повторная накрутка', text: 'Снова 5 и более ответов за сутки.' },
  new_accounts: { badge: 'Повторная накрутка', text: 'Снова 3 и более ответа с аккаунтов младше суток.' },
  complaints: { badge: 'Много жалоб', text: '5 и более учтённых жалоб за 30 дней или одинаковые жалобы от покупателей, которые строили маршрут или звонили. Проверьте карточки продавца.' },
};
const AUTO = 'Если не решать, через 14 дней засчитаются только ответы покупателей с маршрутом, звонком или оценками других продавцов.';
// PO 10.12: the system recommends; the operator confirms with one tap.
const advice = (f: OperatorRatingFlag) => {
  const weak = f.held.filter((h) => !h.serverVisitSignal || h.newAccount).length;
  return { exclude: weak * 2 > f.held.length, weak, total: f.held.length };
};
const time = (v: string) => new Intl.DateTimeFormat('ru-KZ', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
const ratingText = (f: OperatorRatingFlag) => f.rating.shown && f.rating.sharePercent !== null
  ? `Всё совпало у ${f.rating.sharePercent}% · оценок: ${f.rating.count}`
  : `Оценок пока мало: ${f.rating.count} из 5`;

// seller-rating §3.5 as amended by PO 10.12: only repeated anomalies and large complaint counts reach the operator.
export function RatingFlags() {
  const [flags, setFlags] = useState<OperatorRatingFlag[] | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
  const [excluding, setExcluding] = useState<string | null>(null), [rationale, setRationale] = useState('');
  const pending = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/operator/rating-flags', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error('flags');
        const data = await response.json() as { flags: OperatorRatingFlag[] };
        if (!controller.signal.aborted) { setFlags(data.flags); setError(''); }
      } catch { if (!controller.signal.aborted) setError('Не удалось открыть записи рейтинга. Повторите.'); }
    })();
    return () => controller.abort();
  }, [attempt]);
  async function resolve(input: ResolveRatingFlag) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/operator/rating-flags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), cache: 'no-store' });
      const data = await response.json() as { flags?: OperatorRatingFlag[] };
      if (response.status === 409) { setError('Запись уже решена. Список обновлён.'); setAttempt((v) => v + 1); return; }
      if (!response.ok || !data.flags) throw Error('resolve');
      setFlags(data.flags); setExcluding(null); setRationale('');
    } catch { setError('Не удалось записать решение. Повторите действие.'); } finally { pending.current = false; setBusy(false); }
  }
  const key = (f: OperatorRatingFlag) => `${f.sellerId}:${f.kind}`;
  return <>
    <p className="c">Только повторы и крупные случаи. Остальное система решает сама.</p>
    {flags === null && !error ? <SkeletonRows /> : flags?.length === 0 ? <p className="t">Проверять нечего</p> : flags?.map((f) => <article key={key(f)} className="report-panel" data-testid={`rating-flag-${f.kind}`}>
      <span className="report-unverified report-disputed">{KINDS[f.kind].badge}</span>
      <b>{f.sellerName}</b>
      <p className="t">{KINDS[f.kind].text}</p>
      <p className="c">{time(f.at)} · {ratingText(f)} · учтённых жалоб за 30 дней: {f.complaints}</p>
      {f.kind !== 'complaints' && (() => { const a = advice(f); return <>
        <p className="report-advice" data-testid="rating-flag-advice"><b>Совет системы: {a.exclude ? 'не учитывать' : 'учитывать'}.</b> {a.weak} из {a.total} ответов без маршрута и звонка или с аккаунтов младше суток.</p>
        <p className="c">{AUTO}</p>
        <details className="report-details"><summary>Показать ответы · {a.total}</summary><ul className="t" style={{ margin: 0, paddingLeft: 20 }}>
          {f.held.map((h) => <li key={h.id}>{time(h.at)} · {h.outcome === 'matched' ? 'Всё совпало' : 'Есть проблема'} · {h.serverVisitSignal ? 'был маршрут или звонок' : 'без маршрута и звонка'}{h.newAccount ? ' · аккаунт младше суток' : ''}</li>)}
        </ul></details>
      </>; })()}
      {f.kind === 'complaints'
        ? <button type="button" className="btn btn-o w" disabled={busy} onClick={() => void resolve({ sellerId: f.sellerId, kind: 'complaints', resolution: 'reviewed', rationale: '' })}>Проверено</button>
        : excluding === key(f) ? <>
          <label htmlFor={`flag-rationale-${f.sellerId}`}>Причина · только для оператора</label>
          <textarea id={`flag-rationale-${f.sellerId}`} maxLength={300} value={rationale} onChange={(e) => setRationale(e.target.value)} disabled={busy} />
          <button type="button" className="btn btn-p w" disabled={busy} onClick={() => { if (!rationale.trim()) { setError('Укажите причину.'); return; } void resolve({ sellerId: f.sellerId, kind: f.kind, resolution: 'exclude', rationale }); }}>Не учитывать эти ответы</button>
          <button type="button" className="btn btn-g w" disabled={busy} onClick={() => { setExcluding(null); setRationale(''); }}>Отмена</button>
        </> : <>
          <button type="button" className={`btn ${advice(f).exclude ? 'btn-o' : 'btn-p'} w`} disabled={busy} onClick={() => void resolve({ sellerId: f.sellerId, kind: f.kind, resolution: 'count', rationale: '' })} data-testid="rating-flag-count">Учитывать ответы</button>
          <button type="button" className={`btn ${advice(f).exclude ? 'btn-p' : 'btn-o'} w`} disabled={busy} onClick={() => { setExcluding(key(f)); setRationale(''); }}>Не учитывать ответы</button>
        </>}
    </article>)}
    {error && <p role="alert" className="emsg">{error}</p>}
    {error && flags === null && <button type="button" className="btn btn-o" onClick={() => setAttempt((v) => v + 1)}>Повторить</button>}
  </>;
}
