'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { KaidaIcon } from '../../_components/KaidaIcon';
import { ErrorLine } from '../../seller/_kaida/ui';
import type { OperatorCardView } from '../../../modules/moderation/contracts/moderation.contract';
import type { CatalogCategoryView } from '../../../modules/moderation/contracts/operator-catalog.contract';
import styles from './operator-catalog.module.css';

// operator-free-title-catalog §2 «Карточка оператора: секция «Каталог»»: link to an existing catalog Product, add a new
// one (RU required, KK optional — PO decision «А») or mark «Проверено, каталог не нужен». Inline, not a sheet: input
// inside the one card screen (PROJECT_RULES §18.4). Russian only.

type Mode = 'none' | 'link' | 'create';
type Product = { id: string; name: string };

class ActionError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super('operator catalog action');
  }
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json' } });
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok) throw new ActionError(response.status, body);
  return body as T;
}

const wrapButton = (variant: string, extra = '') => `btn ${variant} w ${styles.wrap}${extra ? ` ${extra}` : ''}`;

export function formatCatalogLinkPreview(cardTitle: string, productName: string): string {
  return `Карточка «${cardTitle}» будет привязана к товару каталога «${productName}». Дубликат не создаётся.`;
}

export function findExactCatalogMatch(nameRu: string, candidates: Product[]): Product | null {
  const normalized = nameRu.trim().toLowerCase();
  if (!normalized) return null;
  return candidates.find((item) => item.name.trim().toLowerCase() === normalized) ?? null;
}

export type CatalogCreateErrors = { nameRu?: string; nameKk?: string; categoryCode?: string; aliases?: string };

export function splitNameVariants(text: string): string[] {
  return text.split(',').map((variant) => variant.trim()).filter((variant) => variant !== '');
}

export function validateCatalogCreate(values: {
  nameRu: string;
  nameKk: string;
  categoryCode: string;
  aliases: string;
}): CatalogCreateErrors {
  const errors: CatalogCreateErrors = {};
  const nameRu = values.nameRu.trim();
  if (nameRu.length < 2 || nameRu.length > 80) errors.nameRu = 'Введите название на русском: от 2 до 80 символов.';
  const nameKk = values.nameKk.trim();
  if (nameKk !== '' && (nameKk.length < 2 || nameKk.length > 80)) errors.nameKk = 'Название на казахском — от 2 до 80 символов или оставьте пустым.';
  if (values.categoryCode === '') errors.categoryCode = 'Выберите категорию.';
  const variants = splitNameVariants(values.aliases);
  if (variants.length > 10 || variants.some((variant) => variant.length < 2 || variant.length > 80)) {
    errors.aliases = 'До 10 вариантов названия, каждый от 2 до 80 символов.';
  }
  return errors;
}

export function CatalogSection({ card, onCard, onToast }: {
  card: OperatorCardView;
  onCard: (card: OperatorCardView) => void;
  onToast: (text: string) => void;
}) {
  const ids = useId();
  const [mode, setMode] = useState<Mode>('none');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function act(run: () => Promise<OperatorCardView>, toast: string) {
    setBusy(true);
    setFailed(false);
    try {
      onCard(await run());
      setMode('none');
      onToast(toast);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const link = (product: Product) => act(
    async () => (await call<{ card: OperatorCardView }>(`/api/operator/cards/${card.cardId}/catalog-link`, {
      method: 'POST', body: JSON.stringify({ productId: product.id }),
    })).card,
    'Карточка привязана к каталогу',
  );

  const toggle = (next: Mode) => { setFailed(false); setMode((current) => current === next ? 'none' : next); };

  return (
    <section className="card" aria-labelledby={`${ids}-h`} data-testid="operator-catalog">
      <h3 className="ov" id={`${ids}-h`}>Каталог</h3>
      {card.inCatalog ? (
        <>
          <span className={`bd bd-ok ${styles.badge}`}>
            <KaidaIcon name="check" size={14} /><span className={styles.name}>Привязана к каталогу: {card.productName}</span>
          </span>
          <button type="button" className={wrapButton('btn-o')} disabled={busy} onClick={() => void act(
            async () => (await call<{ card: OperatorCardView }>(`/api/operator/cards/${card.cardId}/catalog-link`, { method: 'DELETE' })).card,
            'Карточка отвязана от каталога',
          )}>Отвязать от каталога</button>
        </>
      ) : (
        <>
          {card.catalogDismissed
            ? <span className={`bd bd-n ${styles.badge}`}><KaidaIcon name="check" size={14} /><span>Проверено, каталог не нужен</span></span>
            : <span className={`bd bd-warn ${styles.badge}`}><KaidaIcon name="info" size={14} /><span>Товар вне каталога · свободное название</span></span>}
          <div className={styles.actions}>
            <div className={styles.modeGroup} data-testid="operator-catalog-link-group">
              <p className={styles.modeTitle}>1. Если товар уже есть в каталоге</p>
              <button
                type="button"
                className={wrapButton('btn-o')}
                aria-expanded={mode === 'link'}
                aria-controls={`${ids}-link`}
                disabled={busy}
                onClick={() => toggle('link')}
                data-testid="operator-catalog-link-toggle"
              >
                <KaidaIcon name="link" size={20} />Привязать к существующему
              </button>
              {mode === 'link' && (
                <LinkPanel
                  id={`${ids}-link`}
                  cardTitle={card.title}
                  busy={busy}
                  onPick={(product) => void link(product)}
                />
              )}
            </div>

            <div className={styles.modeGroup} data-testid="operator-catalog-create-group">
              <p className={styles.modeTitle}>2. Если товара ещё нет в каталоге</p>
              <button
                type="button"
                className={wrapButton('btn-o')}
                aria-expanded={mode === 'create'}
                aria-controls={`${ids}-create`}
                disabled={busy}
                onClick={() => toggle('create')}
                data-testid="operator-catalog-create-toggle"
              >
                <KaidaIcon name="plus" size={20} />Создать новый товар
              </button>
              {mode === 'create' && (
                <CreatePanel
                  id={`${ids}-create`}
                  cardId={card.cardId}
                  cardTitle={card.title}
                  initialName={card.title}
                  busy={busy}
                  setBusy={setBusy}
                  onCreated={(next) => { onCard(next); setMode('none'); onToast('Товар добавлен в каталог, карточка привязана'); }}
                  onLinkExisting={(product) => void link(product)}
                />
              )}
            </div>

            {card.catalogDismissed ? (
              <button type="button" className={wrapButton('btn-g')} disabled={busy} onClick={() => void act(
                async () => (await call<{ card: OperatorCardView }>(`/api/operator/cards/${card.cardId}/catalog-dismiss`, { method: 'DELETE' })).card,
                'Карточка снова в очереди «Вне каталога»',
              )}>Вернуть в очередь «Вне каталога»</button>
            ) : (
              <button type="button" className={wrapButton('btn-g')} disabled={busy} onClick={() => void act(
                async () => (await call<{ card: OperatorCardView }>(`/api/operator/cards/${card.cardId}/catalog-dismiss`, { method: 'POST' })).card,
                'Отмечено: каталог не нужен',
              )}>Проверено, каталог не нужен</button>
            )}
          </div>
        </>
      )}
      {failed && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>Не удалось выполнить действие. Повторите.</p>
        </div>
      )}
    </section>
  );
}

function LinkPanel({ id, cardTitle, busy, onPick }: {
  id: string; cardTitle: string; busy: boolean; onPick: (product: Product) => void;
}) {
  const [query, setQuery] = useState('');
  // The answer remembers its query: a newer query shows nothing stale while its own answer is on the way.
  const [answer, setAnswer] = useState<{ query: string; status: 'ready' | 'error'; products: Product[] } | null>(null);
  const q = query.trim();
  const current = answer && answer.query === q ? answer : null;
  const products = current?.products ?? [];

  useEffect(() => {
    if (q === '') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const data = await call<{ products: Product[] }>(`/api/operator/catalog/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) setAnswer({ query: q, status: 'ready', products: data.products });
      } catch {
        if (!cancelled) setAnswer({ query: q, status: 'error', products: [] });
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [q]);

  return (
    <div className={styles.panel} id={id}>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-q`}>Найти товар в каталоге</label>
        <input id={`${id}-q`} className="inp" type="search" autoComplete="off" value={query} maxLength={80}
          onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div aria-live="polite">
        {current?.status === 'ready' && products.length === 0 && <p className="c c2">В каталоге такого товара нет</p>}
        {current?.status === 'error' && <p className="c">Не удалось найти. Повторите.</p>}
      </div>
      {products.length > 0 && (
        <ul className={styles.results} aria-label="Совпадения в каталоге">
          {products.map((product) => (
            <li key={product.id} className={styles.resultItem}>
              <p className="ts" style={{ margin: 0 }}>{product.name}</p>
              <p className="c c2" style={{ margin: 0 }} data-testid={`catalog-link-preview-${product.id}`}>
                {formatCatalogLinkPreview(cardTitle, product.name)}
              </p>
              <button type="button" className={wrapButton('btn-o', styles.start)} disabled={busy} onClick={() => onPick(product)}
                aria-label={`Привязать к «${product.name}»`}>
                <KaidaIcon name="link" size={20} /><span className={styles.name}>Привязать к существующему: «{product.name}»</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CreatePanel({ id, cardId, cardTitle, initialName, busy, setBusy, onCreated, onLinkExisting }: {
  id: string; cardId: string; cardTitle: string; initialName: string; busy: boolean; setBusy: (busy: boolean) => void;
  onCreated: (card: OperatorCardView) => void; onLinkExisting: (product: Product) => void;
}) {
  const [values, setValues] = useState({ nameRu: initialName, nameKk: '', categoryCode: '', aliases: '' });
  const [categories, setCategories] = useState<CatalogCategoryView[] | null>(null);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const [errors, setErrors] = useState<CatalogCreateErrors>({});
  const [duplicate, setDuplicate] = useState<Product | null>(null);
  const [matches, setMatches] = useState<Product[]>([]);
  const [failed, setFailed] = useState(false);

  const nameRuRef = useRef<HTMLInputElement>(null);
  const nameKkRef = useRef<HTMLInputElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const aliasesRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    call<{ categories: CatalogCategoryView[] }>('/api/operator/catalog/categories')
      .then((data) => { if (!cancelled) setCategories(data.categories); })
      .catch(() => { if (!cancelled) setCategoriesFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const trimmedRu = values.nameRu.trim();
  useEffect(() => {
    if (trimmedRu.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const data = await call<{ products: Product[] }>(`/api/operator/catalog/search?q=${encodeURIComponent(trimmedRu)}`);
        if (!cancelled) setMatches(data.products.slice(0, 3));
      } catch {
        if (!cancelled) setMatches([]);
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [trimmedRu]);

  const activeMatches = trimmedRu.length >= 2 ? matches : [];
  const exactMatch = duplicate ?? findExactCatalogMatch(values.nameRu, activeMatches);

  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setValues((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => current[field] ? { ...current, [field]: undefined } : current);
    if (field === 'nameRu') setDuplicate(null);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (exactMatch) {
      setDuplicate(exactMatch);
      nameRuRef.current?.focus();
      return;
    }
    const found = validateCatalogCreate(values);
    setErrors(found);
    setFailed(false);
    setDuplicate(null);
    if (Object.keys(found).length > 0) {
      if (found.nameRu) nameRuRef.current?.focus();
      else if (found.nameKk) nameKkRef.current?.focus();
      else if (found.categoryCode) categoryRef.current?.focus();
      else if (found.aliases) aliasesRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await call<{ card?: OperatorCardView }>('/api/operator/catalog/products', {
        method: 'POST',
        body: JSON.stringify({
          nameRu: values.nameRu, nameKk: values.nameKk.trim() === '' ? null : values.nameKk,
          categoryCode: values.categoryCode, aliases: splitNameVariants(values.aliases), linkCardId: cardId,
        }),
      });
      if (!result.card) throw new Error('no card');
      onCreated(result.card);
    } catch (error) {
      const existing = error instanceof ActionError && error.status === 409
        ? (error.body as { error?: { existingProduct?: Product } } | null)?.error?.existingProduct
        : undefined;
      if (existing) {
        setDuplicate(existing);
        nameRuRef.current?.focus();
      } else {
        setFailed(true);
      }
    } finally {
      setBusy(false);
    }
  }

  const describe = (field: keyof CatalogCreateErrors, extra?: string) => [errors[field] ? `${id}-${field}-e` : null, extra].filter(Boolean).join(' ') || undefined;
  const errorCount = Object.values(errors).filter(Boolean).length;

  return (
    <form className={styles.panel} id={id} onSubmit={(event) => void submit(event)} noValidate aria-label="Новый товар в каталоге">
      {errorCount > 0 && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>Проверьте поля формы: {errorCount === 1 ? 'одно поле' : `${errorCount} поля`} с ошибкой.</p>
        </div>
      )}
      <div className="fld">
        <label className="fl" htmlFor={`${id}-ru`}>Название на русском <span className="req">*</span></label>
        <input ref={nameRuRef} id={`${id}-ru`} className={`inp${errors.nameRu || exactMatch ? ' er' : ''}`} value={values.nameRu} maxLength={80} onChange={set('nameRu')} required
          aria-invalid={errors.nameRu || exactMatch ? true : undefined} aria-describedby={describe('nameRu', exactMatch ? `${id}-dup` : undefined)} />
        {errors.nameRu && <ErrorLine id={`${id}-nameRu-e`}>{errors.nameRu}</ErrorLine>}
        {exactMatch && (
          <div id={`${id}-dup`} role="alert" className={styles.previewBox} data-testid="catalog-duplicate-match">
            <ErrorLine><span className={styles.name}>Такой товар уже есть в каталоге: «{exactMatch.name}».</span></ErrorLine>
            <p className="c c2" style={{ margin: 0 }}>{formatCatalogLinkPreview(cardTitle, exactMatch.name)}</p>
            <button type="button" className={wrapButton('btn-o')} disabled={busy} onClick={() => onLinkExisting(exactMatch)}>
              <KaidaIcon name="link" size={20} /><span className={styles.name}>Привязать к «{exactMatch.name}»</span>
            </button>
          </div>
        )}
        {!exactMatch && activeMatches.length > 0 && (
          <div className={styles.previewBox} data-testid="catalog-similar-matches">
            <p className="c" style={{ margin: 0, color: 'var(--ink)' }}>Похожие товары уже есть в каталоге — проверьте перед созданием:</p>
            <ul className={styles.results}>
              {activeMatches.map((match) => (
                <li key={match.id} className={styles.resultItem}>
                  <p className="c c2" style={{ margin: 0 }}>{formatCatalogLinkPreview(cardTitle, match.name)}</p>
                  <button type="button" className={wrapButton('btn-o', styles.start)} disabled={busy} onClick={() => onLinkExisting(match)}>
                    <KaidaIcon name="link" size={20} /><span className={styles.name}>Привязать к существующему: «{match.name}»</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-kk`}>Название на казахском <span className="req">· необязательно</span></label>
        <input ref={nameKkRef} id={`${id}-kk`} className={`inp${errors.nameKk ? ' er' : ''}`} lang="kk" value={values.nameKk} maxLength={80} onChange={set('nameKk')}
          aria-invalid={errors.nameKk ? true : undefined} aria-describedby={describe('nameKk')} />
        {errors.nameKk && <ErrorLine id={`${id}-nameKk-e`}>{errors.nameKk}</ErrorLine>}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-cat`}>Категория <span className="req">*</span></label>
        <select ref={categoryRef} id={`${id}-cat`} className={`inp${errors.categoryCode ? ' er' : ''}`} value={values.categoryCode} onChange={set('categoryCode')} required
          disabled={categories === null} aria-invalid={errors.categoryCode ? true : undefined} aria-describedby={describe('categoryCode')}>
          <option value="">{categories === null ? (categoriesFailed ? 'Не удалось загрузить категории' : 'Загружаем категории…') : 'Выберите категорию'}</option>
          {categories?.map((category) => <option key={category.code} value={category.code}>{category.labelRu}</option>)}
        </select>
        {errors.categoryCode && <ErrorLine id={`${id}-categoryCode-e`}>{errors.categoryCode}</ErrorLine>}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-al`}>Варианты названия · через запятую <span className="req">· необязательно</span></label>
        <input ref={aliasesRef} id={`${id}-al`} className={`inp${errors.aliases ? ' er' : ''}`} value={values.aliases} onChange={set('aliases')}
          aria-invalid={errors.aliases ? true : undefined} aria-describedby={describe('aliases', `${id}-al-hint`)} />
        <p id={`${id}-al-hint`} className="hint">Синонимы или разговорные названия для поиска, до 10 вариантов.</p>
        {errors.aliases && <ErrorLine id={`${id}-aliases-e`}>{errors.aliases}</ErrorLine>}
      </div>
      {failed && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>Не удалось добавить товар. Повторите.</p>
        </div>
      )}
      <button type="submit" className={wrapButton('btn-p')} disabled={busy || exactMatch !== null} data-testid="catalog-create-submit">
        Создать новый товар
      </button>
    </form>
  );
}
