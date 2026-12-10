// Межбуквенный интервал (letter-spacing) привязан к размеру шрифта — PROJECT_RULES.md §18.4.
// Тест проходит по всем CSS в src/ и требует, чтобы каждое правило, задающее размер шрифта,
// брало трекинг из токена своего уровня. Так правило действует и на будущих экранах.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

export type Tier = 'display' | 'headline' | 'title' | 'body' | 'small' | 'caps';

// Значения токенов в src/app/globals.css (:root). Меняются только вместе с §18.4.
const TOKENS: Record<Tier, string> = {
  display: '-0.02em',
  headline: '-0.015em',
  title: '-0.01em',
  body: '0',
  small: '0.01em',
  caps: '0.06em',
};

/** Уровень по размеру при корне 16 px. Верхние текстовые регистры (капс) — отдельный уровень. */
export function tierFor(px: number, uppercase: boolean): Tier {
  if (uppercase) return 'caps';
  if (px >= 28) return 'display';
  if (px >= 24) return 'headline';
  if (px >= 18) return 'title';
  if (px > 12) return 'body';
  return 'small';
}

function toPx(value: string): number | null {
  const sizes = [...value.matchAll(/(\d*\.?\d+)(px|rem)\b/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1));
  if (sizes.length === 0) return null;
  // clamp()/min()/max(): уровень выбирается по наибольшему значению.
  return /^(clamp|min|max)\(/.test(value.trim()) ? Math.max(...sizes) : sizes[0];
}

function fontSizeOf(body: string): number | null {
  const size = body.match(/(?:^|[;\s{])font-size\s*:\s*([^;]+)/);
  if (size) return toPx(size[1]);
  const shorthand = body.match(/(?:^|[;\s{])font\s*:\s*([^;]+)/);
  if (!shorthand) return null;
  const v = shorthand[1].trim();
  if (/^(inherit|initial|unset)\b/.test(v)) return null;
  // Размер в шортхенде стоит перед "/line-height" или перед семейством.
  const fn = v.match(/(?:^|\s)(clamp|min|max)\(/);
  if (fn && fn.index !== undefined) {
    const start = v.indexOf('(', fn.index);
    let depth = 0;
    for (let i = start; i < v.length; i += 1) {
      if (v[i] === '(') depth += 1;
      else if (v[i] === ')' && (depth -= 1) === 0) return toPx(v.slice(fn.index, i + 1).trim());
    }
    return null;
  }
  const m = v.match(/(\d*\.?\d+(?:px|rem))(?=\s*\/|\s+[A-Za-z"'v])/);
  return m ? toPx(m[1]) : null;
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return p.endsWith('.css') ? [p] : [];
  });
}

type Finding = { file: string; selector: string; px: number; expected: Tier; actual: string };

export function audit(): Finding[] {
  const findings: Finding[] = [];
  for (const file of cssFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const rawBody = m[2];
      if (/tracking:\s*exempt/.test(rawBody)) continue; // осознанное исключение с причиной в комментарии
      const body = rawBody.replace(/\/\*[\s\S]*?\*\//g, '');
      const px = fontSizeOf(body);
      if (px == null) continue;
      const expected = tierFor(px, /text-transform\s*:\s*uppercase/.test(body));
      const ls = body.match(/letter-spacing\s*:\s*([^;]+)/)?.[1].trim() ?? '';
      const ok =
        ls === `var(--track-${expected})` ||
        (expected === 'body' && (ls === '' || ls === '0')) ||
        // Мелкая метка, текст которой уже написан капсом в переводах («ОПТ» / «КӨТЕРМЕ»).
        (px <= 13 && ls === 'var(--track-caps)');
      if (!ok) {
        const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim().split('\n').pop()!.trim();
        findings.push({ file: relative(ROOT, file), selector, px, expected, actual: ls || '(нет)' });
      }
    }
  }
  return findings;
}

describe('трекинг по размеру шрифта (§18.4)', () => {
  it('уровни по размеру', () => {
    expect(tierFor(32, false)).toBe('display');
    expect(tierFor(28, false)).toBe('display');
    expect(tierFor(26, false)).toBe('headline');
    expect(tierFor(22, false)).toBe('title');
    expect(tierFor(18, false)).toBe('title');
    expect(tierFor(17, false)).toBe('body');
    expect(tierFor(13, false)).toBe('body');
    expect(tierFor(12, false)).toBe('small');
    expect(tierFor(12, true)).toBe('caps');
  });

  it('токены в globals.css совпадают с правилом', () => {
    const globals = readFileSync(join(SRC, 'app', 'globals.css'), 'utf8');
    for (const [tier, value] of Object.entries(TOKENS)) {
      const declared = globals.match(new RegExp(`--track-${tier}:\\s*([^;]+);`))?.[1].trim();
      expect(declared, `--track-${tier}`).toBe(value);
    }
  });

  it('каждое правило с размером шрифта берёт трекинг своего уровня', () => {
    expect(audit()).toEqual([]);
  });
});
