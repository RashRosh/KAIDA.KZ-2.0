'use client';

import { useEffect, useId, useState } from 'react';
import { ErrorLine, Ic } from '../../seller/_kaida/ui';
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
            <Ic name="check" /><span className={styles.name}>Привязана к каталогу: {card.productName}</span>
          </span>
          <button type="button" className={wrapButton('btn-o')} disabled={busy} onClick={() => void act(
            async () => (await call<{ card: OperatorCardView }>(`/api/operator/cards/${card.cardId}/catalog-link`, { method: 'DELETE' })).card,
            'Карточка отвязана от каталога',
          )}>Отвязать от каталога</button>
        </>
      ) : (
        <>
          {card.catalogDismissed
            ? <span className={`bd bd-n ${styles.badge}`}><Ic name="check" /><span>Проверено, каталог не нужен</span></span>
            : <span className={`bd bd-warn ${styles.badge}`}><Ic name="info" /><span>Товар вне каталога · свободное название</span></span>}
          <div className={styles.actions}>
            <button type="button" className={wrapButton('btn-o')} aria-expanded={mode === 'link'} aria-controls={`${ids}-link`}
              disabled={busy} onClick={() => toggle('link')}>
              <Ic name="link" className="sm" />Привязать к каталогу
            </button>
            {mode === 'link' && <LinkPanel id={`${ids}-link`} busy={busy} onPick={(product) => void link(product)} />}
            <button type="button" className={wrapButton('btn-o')} aria-expanded={mode === 'create'} aria-controls={`${ids}-create`}
              disabled={busy} onClick={() => toggle('create')}>
              <Ic name="plus" className="sm" />Добавить новый товар в каталог
            </button>
            {mode === 'create' && (
              <CreatePanel id={`${ids}-create`} cardId={card.cardId} initialName={card.title} busy={busy} setBusy={setBusy}
                onCreated={(next) => { onCard(next); setMode('none'); onToast('Товар добавлен в каталог, карточка привязана'); }}
                onLinkExisting={(product) => void link(product)} />
            )}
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

function LinkPanel({ id, busy, onPick }: { id: string; busy: boolean; onPick: (product: Product) => void }) {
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
            <li key={product.id}>
              <button type="button" className={wrapButton('btn-o', styles.start)} disabled={busy} onClick={() => onPick(product)}
                aria-label={`Привязать к «${product.name}»`}>
                <Ic name="link" className="sm" /><span className={styles.name}>{product.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Errors = { nameRu?: string; nameKk?: string; categoryCode?: string; aliases?: string };

function validate(values: { nameRu: string; nameKk: string; categoryCode: string; aliases: string }): Errors {
  const errors: Errors = {};
  const nameRu = values.nameRu.trim();
  if (nameRu.length < 2 || nameRu.length > 80) errors.nameRu = 'Введите название на русском: от 2 до 80 символов.';
  const nameKk = values.nameKk.trim();
  if (nameKk !== '' && (nameKk.length < 2 || nameKk.length > 80)) errors.nameKk = 'Название на казахском — от 2 до 80 символов или оставьте пустым.';
  if (values.categoryCode === '') errors.categoryCode = 'Выберите категорию.';
  const aliases = splitAliases(values.aliases);
  if (aliases.length > 10 || aliases.some((alias) => alias.length < 2 || alias.length > 80)) {
    errors.aliases = 'До 10 алиасов, каждый от 2 до 80 символов.';
  }
  return errors;
}

function splitAliases(text: string) {
  return text.split(',').map((alias) => alias.trim()).filter((alias) => alias !== '');
}

function CreatePanel({ id, cardId, initialName, busy, setBusy, onCreated, onLinkExisting }: {
  id: string; cardId: string; initialName: string; busy: boolean; setBusy: (busy: boolean) => void;
  onCreated: (card: OperatorCardView) => void; onLinkExisting: (product: Product) => void;
}) {
  const [values, setValues] = useState({ nameRu: initialName, nameKk: '', categoryCode: '', aliases: '' });
  const [categories, setCategories] = useState<CatalogCategoryView[] | null>(null);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [duplicate, setDuplicate] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    call<{ categories: CatalogCategoryView[] }>('/api/operator/catalog/categories')
      .then((data) => { if (!cancelled) setCategories(data.categories); })
      .catch(() => { if (!cancelled) setCategoriesFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setValues((current) => ({ ...current, [field]: event.target.value }));
    if (field === 'nameRu') setDuplicate(null);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    setFailed(false);
    setDuplicate(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const result = await call<{ card?: OperatorCardView }>('/api/operator/catalog/products', {
        method: 'POST',
        body: JSON.stringify({
          nameRu: values.nameRu, nameKk: values.nameKk.trim() === '' ? null : values.nameKk,
          categoryCode: values.categoryCode, aliases: splitAliases(values.aliases), linkCardId: cardId,
        }),
      });
      if (!result.card) throw new Error('no card');
      onCreated(result.card);
    } catch (error) {
      const existing = error instanceof ActionError && error.status === 409
        ? (error.body as { error?: { existingProduct?: Product } } | null)?.error?.existingProduct
        : undefined;
      if (existing) setDuplicate(existing);
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const describe = (field: keyof Errors, extra?: string) => [errors[field] ? `${id}-${field}-e` : null, extra].filter(Boolean).join(' ') || undefined;
  const errorCount = Object.keys(errors).length;

  return (
    <form className={styles.panel} id={id} onSubmit={(event) => void submit(event)} noValidate aria-label="Новый товар в каталоге">
      {errorCount > 0 && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>Проверьте поля формы: {errorCount === 1 ? 'одно поле' : `${errorCount} поля`} с ошибкой.</p>
        </div>
      )}
      <div className="fld">
        <label className="fl" htmlFor={`${id}-ru`}>Название на русском <span className="req">*</span></label>
        <input id={`${id}-ru`} className="inp" value={values.nameRu} maxLength={80} onChange={set('nameRu')} required
          aria-invalid={errors.nameRu || duplicate ? true : undefined} aria-describedby={describe('nameRu', duplicate ? `${id}-dup` : undefined)} />
        {errors.nameRu && <ErrorLine id={`${id}-nameRu-e`}>{errors.nameRu}</ErrorLine>}
        {duplicate && (
          <div id={`${id}-dup`} role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <ErrorLine><span className={styles.name}>Такой товар уже есть в каталоге: «{duplicate.name}».</span></ErrorLine>
            <button type="button" className={wrapButton('btn-o')} disabled={busy} onClick={() => onLinkExisting(duplicate)}>
              <Ic name="link" className="sm" /><span className={styles.name}>Привязать к «{duplicate.name}»</span>
            </button>
          </div>
        )}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-kk`}>Название на казахском <span className="req">· необязательно</span></label>
        <input id={`${id}-kk`} className="inp" lang="kk" value={values.nameKk} maxLength={80} onChange={set('nameKk')}
          aria-invalid={errors.nameKk ? true : undefined} aria-describedby={describe('nameKk')} />
        {errors.nameKk && <ErrorLine id={`${id}-nameKk-e`}>{errors.nameKk}</ErrorLine>}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-cat`}>Категория <span className="req">*</span></label>
        <select id={`${id}-cat`} className="inp" value={values.categoryCode} onChange={set('categoryCode')} required
          disabled={categories === null} aria-invalid={errors.categoryCode ? true : undefined} aria-describedby={describe('categoryCode')}>
          <option value="">{categories === null ? (categoriesFailed ? 'Не удалось загрузить категории' : 'Загружаем категории…') : 'Выберите категорию'}</option>
          {categories?.map((category) => <option key={category.code} value={category.code}>{category.labelRu}</option>)}
        </select>
        {errors.categoryCode && <ErrorLine id={`${id}-categoryCode-e`}>{errors.categoryCode}</ErrorLine>}
      </div>
      <div className="fld">
        <label className="fl" htmlFor={`${id}-al`}>Алиасы через запятую <span className="req">· необязательно</span></label>
        <input id={`${id}-al`} className="inp" value={values.aliases} onChange={set('aliases')}
          aria-invalid={errors.aliases ? true : undefined} aria-describedby={describe('aliases')} />
        {errors.aliases && <ErrorLine id={`${id}-aliases-e`}>{errors.aliases}</ErrorLine>}
      </div>
      {failed && (
        <div className="banner err" role="alert" style={{ padding: '10px 12px', borderRadius: 10 }}>
          <p className="c" style={{ color: 'var(--ink)' }}>Не удалось добавить товар. Повторите.</p>
        </div>
      )}
      <button type="submit" className={wrapButton('btn-p')} disabled={busy}>Добавить в каталог и привязать</button>
    </form>
  );
}
