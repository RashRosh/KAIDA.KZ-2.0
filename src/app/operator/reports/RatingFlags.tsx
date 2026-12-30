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

export function formatRatingFlagSummary(f: Pick<OperatorRatingFlag, 'rating'>): string {
  if (f.rating.shown && f.rating.sharePercent !== null) {
    return `Всё совпало у ${f.rating.sharePercent}% · оценок: ${f.rating.count}`;
  }
  if (f.rating.count === 0) return 'Пока нет оценок';
  return `Оценок пока мало: ${f.rating.count} из 5`;
}

export function formatRatingFlagImpact(heldCount: number): { changes: string; unchanged: string } {
  return {
    changes: `В рейтинге: ${heldCount} удержанных ответов не попадут в расчёт рейтинга продавца.`,
    unchanged: 'Без изменений: карточки продавца, их видимость на витрине и открытые жалобы не изменятся.',
  };
}

// seller-rating §3.5 as amended by PO 10.12: only repeated anomalies and large complaint counts reach the operator.
export function RatingFlags() {
  const [flags, setFlags] = useState<OperatorRatingFlag[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [excluding, setExcluding] = useState<string | null>(null);
  const [rationale, setRationale] = useState('');
  const [rationaleError, setRationaleError] = useState('');
  const pending = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const restoreKey = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/operator/rating-flags', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error('flags');
        const data = await response.json() as { flags: OperatorRatingFlag[] };
        if (!controller.signal.aborted) { setFlags(data.flags); setError(''); }
      } catch {
        if (!controller.signal.aborted) setError('Не удалось открыть записи рейтинга. Повторите.');
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (excluding) {
      textareaRef.current?.focus();
      return;
    }
    if (restoreKey.current) {
      const target = triggerRefs.current.get(restoreKey.current);
      restoreKey.current = null;
      target?.focus();
    }
  }, [excluding]);

  async function resolve(input: ResolveRatingFlag) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setRationaleError('');
    try {
      const response = await fetch('/api/operator/rating-flags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        cache: 'no-store',
      });
      const data = await response.json() as { flags?: OperatorRatingFlag[] };
      if (response.status === 409) {
        setError('Запись уже решена. Список обновлён.');
        setAttempt((v) => v + 1);
        return;
      }
      if (!response.ok || !data.flags) throw Error('resolve');
      setFlags(data.flags);
      setExcluding(null);
      setRationale('');
      setRationaleError('');
    } catch {
      setError('Не удалось записать решение. Повторите действие.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const key = (f: OperatorRatingFlag) => `${f.sellerId}:${f.kind}`;

  return (
    <>
      <p className="c">Только повторы и крупные случаи. Действия на этой вкладке относятся только к рейтингу и не снимают карточки с витрины.</p>
      {flags === null && !error ? <SkeletonRows /> : flags?.length === 0 ? <p className="t">Проверять нечего</p> : flags?.map((f) => {
        const flagKey = key(f);
        const impact = formatRatingFlagImpact(f.held.length);
        const hintId = `flag-rationale-hint-${f.sellerId}-${f.kind}`;
        const errId = `flag-rationale-error-${f.sellerId}-${f.kind}`;
        const inputId = `flag-rationale-${f.sellerId}-${f.kind}`;

        return (
          <article key={flagKey} className="report-panel" data-testid={`rating-flag-${f.kind}`}>
            <span className="report-unverified report-disputed">{KINDS[f.kind].badge}</span>
            <b>{f.sellerName}</b>
            <p className="t">{KINDS[f.kind].text}</p>
            <p className="c">{time(f.at)} · {formatRatingFlagSummary(f)} · учтённых жалоб за 30 дней: {f.complaints}</p>
            {f.kind !== 'complaints' && (() => {
              const a = advice(f);
              return (
                <>
                  <p className="report-advice" data-testid="rating-flag-advice">
                    <b>Совет системы: {a.exclude ? 'не учитывать' : 'учитывать'}.</b> {a.weak} из {a.total} ответов без маршрута и звонка или с аккаунтов младше суток.
                  </p>
                  <p className="c">{AUTO}</p>
                  <details className="report-details">
                    <summary>Показать ответы · {a.total}</summary>
                    <ul className="t" style={{ margin: 0, paddingLeft: 20 }}>
                      {f.held.map((h) => (
                        <li key={h.id}>
                          {time(h.at)} · {h.outcome === 'matched' ? 'Всё совпало' : 'Есть проблема'} · {h.serverVisitSignal ? 'был маршрут или звонок' : 'без маршрута и звонка'}{h.newAccount ? ' · аккаунт младше суток' : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              );
            })()}
            {f.kind === 'complaints' ? (
              <>
                <p className="c" data-testid="rating-flag-complaints-scope">Кнопка «Проверено» закрывает только напоминание о рейтинге; карточки продавца не снимаются.</p>
                <button type="button" className="btn btn-o w" disabled={busy} onClick={() => void resolve({ sellerId: f.sellerId, kind: 'complaints', resolution: 'reviewed', rationale: '' })}>Проверено</button>
              </>
            ) : excluding === flagKey ? (
              <div className="fld" data-testid="rating-flag-exclude-panel">
                <div className="report-advice" data-testid="rating-flag-exclude-impact">
                  <p style={{ margin: '0 0 4px' }}><b>Что изменится:</b> {impact.changes}</p>
                  <p style={{ margin: 0 }}><b>Что останется без изменений:</b> {impact.unchanged}</p>
                </div>
                <label htmlFor={inputId}>Внутренняя заметка (только для оператора)</label>
                <textarea
                  ref={textareaRef}
                  id={inputId}
                  className={rationaleError ? 'er' : undefined}
                  maxLength={300}
                  value={rationale}
                  onChange={(e) => {
                    setRationale(e.target.value);
                    if (rationaleError) setRationaleError('');
                  }}
                  disabled={busy}
                  aria-invalid={rationaleError ? true : undefined}
                  aria-describedby={[hintId, rationaleError ? errId : null].filter(Boolean).join(' ')}
                />
                <p id={hintId} className="c">Видно только операторам. Не включайте имя, телефон и другие личные данные покупателя.</p>
                {rationaleError && <p id={errId} role="alert" className="emsg">{rationaleError}</p>}
                <button
                  type="button"
                  className="btn btn-p w"
                  disabled={busy}
                  onClick={() => {
                    if (!rationale.trim()) {
                      setRationaleError('Укажите внутреннюю причину исключения ответов.');
                      textareaRef.current?.focus();
                      return;
                    }
                    void resolve({ sellerId: f.sellerId, kind: f.kind, resolution: 'exclude', rationale });
                  }}
                >
                  Не учитывать эти ответы
                </button>
                <button
                  type="button"
                  className="btn btn-g w"
                  disabled={busy}
                  onClick={() => {
                    restoreKey.current = flagKey;
                    setExcluding(null);
                    setRationale('');
                    setRationaleError('');
                  }}
                >
                  Отмена
                </button>
              </div>
            ) : (
              <>
                <p className="c" data-testid="rating-flag-scope">Решение относится только к рейтингу — карточки продавца на витрине не изменятся.</p>
                <button type="button" className="btn btn-o w" disabled={busy} onClick={() => void resolve({ sellerId: f.sellerId, kind: f.kind, resolution: 'count', rationale: '' })} data-testid="rating-flag-count">Учитывать ответы</button>
                <button
                  ref={(el) => { triggerRefs.current.set(flagKey, el); }}
                  type="button"
                  className="btn btn-o w"
                  disabled={busy}
                  onClick={() => { setExcluding(flagKey); setRationale(''); setRationaleError(''); }}
                  data-testid="rating-flag-exclude-open"
                >
                  Не учитывать ответы
                </button>
              </>
            )}
          </article>
        );
      })}
      {error && <p role="alert" className="emsg">{error}</p>}
      {error && flags === null && <button type="button" className="btn btn-o" onClick={() => setAttempt((v) => v + 1)}>Повторить</button>}
    </>
  );
}
