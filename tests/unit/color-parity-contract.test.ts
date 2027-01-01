import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../../src/app/manifest';
import { ASTAP_BRAND_COLOR, ASTAP_BRAND_WHITE } from '../../src/app/_components/BrandMark';

const ROOT = join(__dirname, '..', '..');

const CANONICAL_TOKENS: Record<string, string> = {
  '--bg-canvas': '#F3F5F8',
  '--bg-sheet': '#FFFFFF',
  '--bg-tint': '#EFF2F6',
  '--bg-ink': '#141820',
  '--bg-hover': '#EFF4FA',
  '--ink': '#171717',
  '--ink-2': '#4A4A4F',
  '--ink-muted': '#6E6E73',
  '--ink-on-dark': '#FFFFFF',
  '--brand': '#9900CC',
  '--brand-astap': '#9900CC',
  '--astap-brand': '#9900CC',
  '--astap-action': '#9900CC',
  '--brand-hover': '#7B06A4',
  '--astap-action-hover': '#7B06A4',
  '--brand-deep': '#4C0566',
  '--brand-soft': '#F8EDFC',
  '--astap-action-soft': '#F8EDFC',
  '--brand-ink': '#9900CC',
  '--brand-tint': '#FAF5FF',
  '--brand-tint-2': '#F3E8FF',
  '--sun': '#FEC92F',
  '--on-sun': '#141820',
  '--ok': '#15803D',
  '--ok-soft': '#EDF7F0',
  '--hydro': '#006BB3',
  '--hydro-soft': '#EAF5FC',
  '--warn': '#9A5500',
  '--warn-soft': '#FEF4E6',
  '--danger': '#C0262D',
  '--danger-soft': '#FDEEEF',
  '--hairline': 'rgba(15, 23, 42, 0.09)',
  '--hairline-strong': 'rgba(15, 23, 42, 0.18)',
  '--ctrl-border-visible': '#7B8798',
  '--line-control': '#7B8798',
  '--astap-line-control': '#7B8798',
  '--astap-canvas': '#F3F5F8',
  '--astap-surface': '#FFFFFF',
  '--astap-sunken': '#EFF2F6',
};

const FORBIDDEN_LEGACY_COLOR_RE =
  /#(?:7e71b1|685b9e|635599|57498c|524585|473b75|594b8e|857b9e|938bae|9073a0|f7f6fb|f6f5fa|faf9fd|fdfbff|efecf7|efedf6|f2eff9|f3f1fa|e4e0ee|e3dff0|cdc7dc|cfc8e6|cfc9e0|dfdaee|c3bbe0|cbc4de|9b90c9|1b1829|1b0d22|4e4865|523a61|68627f|6c517c|faf3fe|f9f4fd|f4e9fb|e9d9f2|f8e5ff|7a06a3|5b0a7a|fcf6e9|faebce|b21f41|9c253d|007950|1f7a53|9c5a00|9d4700|8a5a00|2b234a|f2b13a)\b|rgba?\(\s*(?:126\s*,\s*113\s*,\s*177|104\s*,\s*91\s*,\s*158|99\s*,\s*85\s*,\s*153|87\s*,\s*73\s*,\s*140|71\s*,\s*59\s*,\s*117|169\s*,\s*159\s*,\s*214|239\s*,\s*236\s*,\s*247|246\s*,\s*244\s*,\s*252|253\s*,\s*251\s*,\s*255|244\s*,\s*233\s*,\s*251|27\s*,\s*13\s*,\s*34|31\s*,\s*16\s*,\s*38|37\s*,\s*29\s*,\s*51|178\s*,\s*31\s*,\s*65)\b/i;

const TOKEN_REGISTRY_FILES = new Set([
  'src/app/globals.css',
  'src/app/seller/kaida.css',
  'src/app/seller/kaida-app.css',
]);

const SINGLE_FILE_LITERAL_ALLOWLIST: Record<string, readonly RegExp[]> = {
  'src/app/_components/BrandMark.tsx': [/^#9900cc$/i, /^#ffffff$/i],
  'src/app/layout.tsx': [/^#9900cc$/i],
  'src/app/manifest.ts': [/^#9900cc$/i, /^#f3f5f8$/i],
  'src/app/seller/_components/photo-prepare.ts': [/^#fff$/i, /^#ffffff$/i],
  'src/app/(buyer)/_ui/welcome-routes.ts': [/.*/],
};

const UNIVERSAL_LITERAL_ALLOWLIST: readonly RegExp[] = [
  /^#(?:fff|ffffff)$/i,
  /^#a6d04a$/i,
  /^#d18ee8$/i,
  /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/i,
  /^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)$/i,
  /^rgba\(\s*15\s*,\s*23\s*,\s*42\s*,\s*[0-9.]+\s*\)$/i,
  /^rgba\(\s*153\s*,\s*0\s*,\s*204\s*,\s*[0-9.]+\s*\)$/i,
];

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectFiles(full, exts));
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

function normalizeCssValue(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseRootTokens(css: string): Map<string, string> {
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  if (!rootMatch) throw new Error('Could not locate :root block in src/app/globals.css');
  const map = new Map<string, string>();
  const body = rootMatch[1]!.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    map.set(match[1]!, match[2]!.trim());
  }
  return map;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function stripCommentsPreservingLines(source: string, isCss: boolean): string {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  if (isCss) return noBlock;
  return noBlock.replace(/(^|[^:\\])\/\/[^\n]*/g, (m, prefix: string) => prefix + ' '.repeat(m.length - prefix.length));
}

describe('CreelMark -> ASTAP 1:1 color parity contract', () => {
  it('declares exact canonical CreelMark tokens in src/app/globals.css', () => {
    const globals = readFileSync(join(ROOT, 'src', 'app', 'globals.css'), 'utf8');
    const tokens = parseRootTokens(globals);

    for (const [name, expected] of Object.entries(CANONICAL_TOKENS)) {
      const actual = tokens.get(name);
      expect(actual, `globals.css :root must define ${name}`).toBeDefined();
      expect(normalizeCssValue(actual!), `${name} value mismatch`).toBe(normalizeCssValue(expected));
    }
  });

  it('keeps BrandMark, layout, manifest, and public brand/UI SVGs aligned with CreelMark parity', () => {
    expect(ASTAP_BRAND_COLOR).toBe('#9900CC');
    expect(ASTAP_BRAND_WHITE).toBe('#FFFFFF');

    const layoutSrc = readFileSync(join(ROOT, 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layoutSrc).toContain("themeColor: '#9900CC'");

    const manifestData = manifest();
    expect(manifestData.theme_color).toBe('#9900CC');
    expect(manifestData.background_color).toBe('#F3F5F8');

    const iconSvg = readFileSync(join(ROOT, 'public', 'icons', 'icon.svg'), 'utf8');
    expect(iconSvg).toContain('fill="#9900CC"');
    expect(iconSvg).toContain('fill="#FFFFFF"');

    const photoFallback = readFileSync(join(ROOT, 'public', 'brand', 'photo-fallback.svg'), 'utf8');
    expect(photoFallback).toContain('stroke="#6E6E73"');

    const selectDown = readFileSync(join(ROOT, 'public', 'kaida', 'select-down.svg'), 'utf8');
    expect(selectDown).toContain('stroke="#4A4A4F"');
  });

  it('satisfies all WCAG 2.1 AA text (>=4.5:1) and UI control (>=3.0:1) contrast thresholds from globals.css', () => {
    const globals = readFileSync(join(ROOT, 'src', 'app', 'globals.css'), 'utf8');
    const tokens = parseRootTokens(globals);
    const hex = (name: string) => {
      const value = tokens.get(name);
      expect(value, `missing ${name}`).toMatch(/^#[0-9a-fA-F]{6}$/);
      return value!;
    };

    const checks: Array<[string, string, number]> = [
      ['--brand', '--bg-sheet', 4.5],
      ['--brand', '--bg-canvas', 4.5],
      ['--brand', '--brand-soft', 4.5],
      ['--ink-on-dark', '--brand', 4.5],
      ['--ink', '--bg-canvas', 4.5],
      ['--ink-2', '--bg-canvas', 4.5],
      ['--ink-muted', '--bg-canvas', 4.5],
      ['--ink-muted', '--bg-tint', 4.5],
      ['--on-sun', '--sun', 4.5],
      ['--ok', '--ok-soft', 4.5],
      ['--warn', '--warn-soft', 4.5],
      ['--danger', '--danger-soft', 4.5],
      ['--hydro', '--hydro-soft', 4.5],
      ['--ctrl-border-visible', '--bg-sheet', 3.0],
      ['--ctrl-border-visible', '--bg-canvas', 3.0],
      ['--ctrl-border-visible', '--bg-tint', 3.0],
    ];

    for (const [fg, bg, minRatio] of checks) {
      const ratio = contrastRatio(hex(fg), hex(bg));
      expect(ratio, `contrast(${fg} ${hex(fg)}, ${bg} ${hex(bg)}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(minRatio);
    }
  });

  it('forbids any retired ASTAP muted-lavender or legacy KAIDA color literals across src/**/*.{css,ts,tsx}', () => {
    const files = collectFiles(join(ROOT, 'src'), ['.css', '.ts', '.tsx']);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      const stripped = stripCommentsPreservingLines(readFileSync(file, 'utf8'), file.endsWith('.css'));
      const lines = stripped.split('\n');
      lines.forEach((line, idx) => {
        const match = line.match(FORBIDDEN_LEGACY_COLOR_RE);
        if (match) {
          violations.push(`${rel}:${idx + 1}: ${match[0]}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('forbids arbitrary color literals in src/app/** component CSS and TSX outside canonical tokens & documented exceptions', () => {
    const files = collectFiles(join(ROOT, 'src', 'app'), ['.css', '.ts', '.tsx']);
    const colorLiteralRe = /(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)|oklch\([^)]+\))/g;
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      if (TOKEN_REGISTRY_FILES.has(rel)) continue;

      const fileAllowlist = SINGLE_FILE_LITERAL_ALLOWLIST[rel] ?? [];
      const stripped = stripCommentsPreservingLines(readFileSync(file, 'utf8'), file.endsWith('.css'));
      const lines = stripped.split('\n');

      lines.forEach((line, idx) => {
        for (const match of line.matchAll(colorLiteralRe)) {
          const literal = match[0]!;
          const allowed =
            UNIVERSAL_LITERAL_ALLOWLIST.some((re) => re.test(literal)) ||
            fileAllowlist.some((re) => re.test(literal));
          if (!allowed) {
            violations.push(`${rel}:${idx + 1}: ${literal}`);
          }
        }
      });
    }

    expect(violations).toEqual([]);
  });
});
