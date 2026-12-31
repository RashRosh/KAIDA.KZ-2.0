import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import manifest from '../../src/app/manifest';
import {
  ASTAP_BRAND_COLOR,
  ASTAP_BRAND_WHITE,
  ASTAP_MARK_PATH,
  ASTAP_MARK_VIEWBOX,
  ASTAP_WORDMARK_PATHS,
  ASTAP_WORDMARK_VIEWBOX,
  BrandMark,
  BrandWordmark,
} from '../../src/app/_components/BrandMark';
import { KaidaIcon } from '../../src/app/_components/KaidaIcon';
import { KaidaMark } from '../../src/app/(buyer)/_ui/KaidaMark';
import { KaidaWordmark } from '../../src/app/(buyer)/_ui/SearchIcon';
import { buyerKk } from '../../src/i18n/dictionaries/buyer.kk';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import { sellerKk } from '../../src/i18n/dictionaries/seller.kk';
import { sellerRu } from '../../src/i18n/dictionaries/seller.ru';
import { getLegalDocument } from '../../src/modules/legal/legal-documents';

const ROOT = join(__dirname, '..', '..');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Exact verbatim vector geometry from owner SVG inputs (`astap logo.svg` & `astap compact.svg`).
const OWNER_WORDMARK_PATHS = [
  'M60.52 2.69c1.17,0 2.24,0.15 3.2,0.45 0.96,0.3 1.77,0.77 2.4,1.39 0.64,0.62 1.1,1.41 1.38,2.36 0.28,0.95 0.33,2.07 0.15,3.38 -0.39,2.83 -2.48,6.53 -5.31,7.46 -0.5,0.16 -1.88,0.25 -2.42,-1.3 -0.48,-1.38 0.86,-2.55 1.11,-2.72 1.94,-1.29 2.58,-4.14 1.15,-6.22 -0.42,-0.61 -1.09,-0.91 -2.03,-0.91 -0.37,0 -0.71,0.04 -1.01,0.13 -0.3,0.09 -0.57,0.19 -0.8,0.31l-0.88 6.44 -0.51 3.95 0 0 -0.39 2.8c-0.2,0.06 -0.52,0.12 -0.96,0.19 -0.44,0.07 -0.88,0.1 -1.33,0.1 -0.43,0 -0.81,-0.03 -1.14,-0.09 -0.33,-0.06 -0.61,-0.18 -0.82,-0.35 -0.21,-0.18 -0.35,-0.41 -0.43,-0.72 -0.08,-0.3 -0.08,-0.7 -0.01,-1.19l1.64 -12c0.07,-0.53 0.24,-0.96 0.51,-1.29 0.27,-0.33 0.62,-0.63 1.05,-0.91 0.66,-0.39 1.45,-0.7 2.38,-0.94 0.93,-0.23 1.95,-0.35 3.06,-0.35z',
  'M44.4 14.21c0.33,0 0.7,-0.03 1.11,-0.1 0.41,-0.07 0.72,-0.16 0.93,-0.28l0.32 -2.34 0.42 -3.28 0.03 -0.21c0.08,-0.57 -0.12,-0.97 -0.58,-1.22 -0.46,-0.24 -1.17,-0.37 -2.1,-0.37 -0.74,0 -1.48,0.08 -2.2,0.23 -0.72,0.16 -1.39,0.35 -1.98,0.59 -0.23,-0.18 -0.41,-0.44 -0.53,-0.81 -0.13,-0.36 -0.16,-0.74 -0.11,-1.13 0.07,-0.51 0.25,-0.91 0.53,-1.22 0.29,-0.3 0.7,-0.56 1.23,-0.78 0.6,-0.21 1.29,-0.37 2.07,-0.47 0.78,-0.1 1.52,-0.15 2.2,-0.15 1.05,0 2,0.11 2.84,0.32 0.84,0.21 1.54,0.54 2.09,0.98 0.56,0.44 0.95,1 1.19,1.67 0.24,0.67 0.3,1.47 0.17,2.39l-0.89 6.56c-0.07,0.51 -0.27,0.92 -0.59,1.24 -0.33,0.32 -0.7,0.6 -1.12,0.83 -1.37,0.76 -3.21,1.14 -5.52,1.14 -1.03,0 -1.95,-0.1 -2.76,-0.29 -0.8,-0.2 -1.48,-0.49 -2.02,-0.88 -0.54,-0.39 -0.93,-0.89 -1.17,-1.49 -0.24,-0.61 -0.3,-1.31 -0.2,-2.11 0.18,-1.35 0.73,-2.38 1.62,-3.1 0.6,-0.49 1.39,-0.85 2.36,-1.09 0.49,-0.11 2.11,-0.25 2.45,0.98 0.36,1.29 -0.56,1.9 -1.02,2.19 -0.06,0.03 -0.11,0.07 -0.16,0.1 -0.02,0.02 -0.04,0.03 -0.06,0.05 -0.21,0.18 -0.34,0.41 -0.37,0.7 -0.05,0.39 0.05,0.71 0.32,0.95 0.27,0.24 0.77,0.37 1.49,0.37z',
  'M33.15 12.48c-0.07,0.51 0.04,0.87 0.34,1.08 0.29,0.21 0.73,0.32 1.32,0.32 0.29,0 0.6,-0.02 0.92,-0.07 0.32,-0.05 0.6,-0.11 0.85,-0.19 0.15,0.21 0.27,0.45 0.36,0.72 0.09,0.26 0.11,0.58 0.06,0.95 -0.1,0.74 -0.46,1.35 -1.08,1.82 -0.62,0.47 -1.63,0.7 -3.04,0.7 -1.72,0 -2.99,-0.39 -3.81,-1.17 -0.82,-0.78 -1.11,-2.05 -0.87,-3.81l1.71 -12.54c0.22,-0.06 0.54,-0.12 0.95,-0.19 0.41,-0.07 0.84,-0.1 1.29,-0.1 0.86,0 1.51,0.15 1.94,0.45 0.44,0.3 0.59,0.94 0.46,1.92l-0.26 1.87 3.84 0c0.09,0.21 0.16,0.48 0.23,0.81 0.06,0.32 0.07,0.68 0.02,1.07 -0.09,0.68 -0.31,1.18 -0.66,1.48 -0.34,0.3 -0.77,0.45 -1.28,0.45l-2.67 0 -0.6 4.42z',
  'M27.19 13.12c-0.2,1.48 -0.92,2.65 -2.14,3.49 -1.23,0.84 -2.92,1.26 -5.09,1.26 -0.82,0 -1.57,-0.06 -2.26,-0.18 -0.69,-0.12 -1.26,-0.3 -1.73,-0.54 -0.46,-0.24 -0.81,-0.55 -1.05,-0.92 -0.23,-0.37 -0.31,-0.81 -0.25,-1.32 0.06,-0.47 0.22,-0.86 0.45,-1.19 0.24,-0.32 0.51,-0.59 0.81,-0.81 0.52,0.31 1.14,0.59 1.83,0.83 0.7,0.24 1.53,0.37 2.48,0.37 0.61,0 1.08,-0.09 1.43,-0.26 0.35,-0.18 0.54,-0.41 0.58,-0.7 0.04,-0.27 -0.05,-0.49 -0.26,-0.64 -0.21,-0.16 -0.59,-0.28 -1.12,-0.38l-0.85 -0.18c-1.65,-0.33 -2.85,-0.85 -3.58,-1.57 -0.73,-0.71 -1.01,-1.73 -0.83,-3.06 0.1,-0.72 0.34,-1.38 0.74,-1.96 0.39,-0.59 0.9,-1.07 1.52,-1.46 0.62,-0.39 1.34,-0.69 2.16,-0.91 0.82,-0.21 1.71,-0.32 2.67,-0.32 0.72,0 1.39,0.05 2.01,0.16 0.62,0.11 1.15,0.27 1.59,0.48 0.44,0.21 0.77,0.49 1,0.83 0.23,0.34 0.31,0.75 0.24,1.22 -0.06,0.45 -0.2,0.83 -0.41,1.16 -0.21,0.32 -0.46,0.59 -0.74,0.81 -0.14,-0.1 -0.36,-0.2 -0.66,-0.31 -0.3,-0.11 -0.63,-0.2 -0.99,-0.29 -0.36,-0.09 -0.72,-0.16 -1.1,-0.22 -0.37,-0.06 -0.72,-0.09 -1.03,-0.09 -0.64,0 -1.15,0.07 -1.52,0.22 -0.37,0.15 -0.58,0.38 -0.62,0.69 -0.03,0.21 0.04,0.39 0.22,0.53 0.18,0.14 0.53,0.26 1.06,0.38l0.88 0.2c1.82,0.43 3.07,1.02 3.76,1.77 0.69,0.75 0.95,1.72 0.79,2.91z',
  'M6.69 14.21c0.33,0 0.7,-0.03 1.11,-0.1 0.41,-0.07 0.72,-0.16 0.93,-0.28l0.32 -2.34 0.42 -3.28 0.03 -0.21c0.08,-0.57 -0.12,-0.97 -0.58,-1.22 -0.46,-0.24 -1.17,-0.37 -2.1,-0.37 -0.74,0 -1.48,0.08 -2.2,0.23 -0.72,0.16 -1.39,0.35 -1.98,0.59 -0.23,-0.18 -0.41,-0.44 -0.53,-0.81 -0.13,-0.36 -0.16,-0.74 -0.11,-1.13 0.07,-0.51 0.25,-0.91 0.53,-1.22 0.29,-0.3 0.7,-0.56 1.23,-0.78 0.6,-0.21 1.29,-0.37 2.07,-0.47 0.78,-0.1 1.52,-0.15 2.2,-0.15 1.05,0 2,0.11 2.84,0.32 0.84,0.21 1.54,0.54 2.09,0.98 0.56,0.44 0.95,1 1.19,1.67 0.24,0.67 0.3,1.47 0.17,2.39l-0.89 6.56c-0.07,0.51 -0.27,0.92 -0.59,1.24 -0.33,0.32 -0.7,0.6 -1.12,0.83 -1.37,0.76 -3.21,1.14 -5.52,1.14 -1.03,0 -1.95,-0.1 -2.76,-0.29 -0.8,-0.2 -1.48,-0.49 -2.02,-0.88 -0.54,-0.39 -0.93,-0.89 -1.17,-1.49 -0.24,-0.61 -0.3,-1.31 -0.2,-2.11 0.18,-1.35 0.73,-2.38 1.62,-3.1 0.6,-0.49 1.39,-0.85 2.36,-1.09l0 0c0.49,-0.11 2.11,-0.25 2.45,0.98 0.36,1.29 -0.56,1.9 -1.02,2.19l-0 0c-0.06,0.03 -0.11,0.07 -0.15,0.1l-0 0 -0 0c-0.02,0.02 -0.04,0.03 -0.05,0.04l-0 0 -0 0c-0.21,0.18 -0.34,0.41 -0.37,0.7 -0.05,0.39 0.05,0.71 0.32,0.95 0.27,0.24 0.77,0.37 1.49,0.37z',
] as const;

const OWNER_COMPACT_PATH =
  'M2.61 3.55c0.07,0 0.15,-0.01 0.24,-0.02 0.09,-0.01 0.15,-0.03 0.2,-0.06l0.07 -0.5 0.09 -0.7 0.01 -0.04c0.02,-0.12 -0.03,-0.21 -0.12,-0.26 -0.1,-0.05 -0.25,-0.08 -0.45,-0.08 -0.16,0 -0.32,0.02 -0.47,0.05 -0.16,0.03 -0.3,0.08 -0.43,0.13 -0.05,-0.04 -0.09,-0.1 -0.11,-0.17 -0.03,-0.08 -0.04,-0.16 -0.02,-0.24 0.01,-0.11 0.05,-0.2 0.11,-0.26 0.06,-0.06 0.15,-0.12 0.26,-0.17 0.13,-0.05 0.28,-0.08 0.44,-0.1 0.17,-0.02 0.33,-0.03 0.47,-0.03 0.23,0 0.43,0.02 0.61,0.07 0.18,0.05 0.33,0.12 0.45,0.21 0.12,0.09 0.2,0.21 0.26,0.36 0.05,0.14 0.06,0.32 0.04,0.51l-0.19 1.41c-0.01,0.11 -0.06,0.2 -0.13,0.27 -0.07,0.07 -0.15,0.13 -0.24,0.18 -0.29,0.16 -0.69,0.25 -1.18,0.25 -0.22,0 -0.42,-0.02 -0.59,-0.06 -0.17,-0.04 -0.32,-0.1 -0.43,-0.19 -0.12,-0.08 -0.2,-0.19 -0.25,-0.32 -0.05,-0.13 -0.07,-0.28 -0.04,-0.45 0.04,-0.29 0.16,-0.51 0.35,-0.67 0.13,-0.1 0.3,-0.18 0.51,-0.23l0 0c0.11,-0.02 0.45,-0.05 0.53,0.21 0.08,0.28 -0.12,0.41 -0.22,0.47l-0 0c-0.01,0.01 -0.02,0.01 -0.03,0.02l-0 0 -0 0c-0,0 -0.01,0.01 -0.01,0.01l-0 0 -0 0c-0.05,0.04 -0.07,0.09 -0.08,0.15 -0.01,0.08 0.01,0.15 0.07,0.2 0.06,0.05 0.16,0.08 0.32,0.08z';

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectFiles(full, exts));
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

describe('ASTAP rebrand — exact owner SVG geometry & brand marks', () => {
  it('preserves exact owner SVG paths verbatim in BrandMark.tsx, KaidaMark, KaidaWordmark, and public/icons/icon.svg', () => {
    expect(ASTAP_BRAND_COLOR).toBe('#7E71B1');
    expect(ASTAP_BRAND_WHITE).toBe('#FEFEFE');
    expect(ASTAP_WORDMARK_VIEWBOX).toBe('0 0 67.76 20.52');
    expect(ASTAP_MARK_VIEWBOX).toBe('0 0 5.37 5.37');
    expect([...ASTAP_WORDMARK_PATHS]).toEqual([...OWNER_WORDMARK_PATHS]);
    expect(ASTAP_MARK_PATH).toBe(OWNER_COMPACT_PATH);

    const wordmarkHtml = renderToStaticMarkup(createElement(BrandWordmark));
    expect(wordmarkHtml).toContain('viewBox="0 0 67.76 20.52"');
    expect(wordmarkHtml).toContain('aria-label="ASTAP"');
    for (const d of OWNER_WORDMARK_PATHS) {
      expect(wordmarkHtml).toContain(`d="${d}"`);
    }

    const wrappedWordmarkHtml = renderToStaticMarkup(createElement(KaidaWordmark));
    expect(wrappedWordmarkHtml).toContain('aria-label="ASTAP"');
    expect(wrappedWordmarkHtml).toContain(OWNER_WORDMARK_PATHS[0]);

    const markGlyphHtml = renderToStaticMarkup(createElement(BrandMark));
    const markTileHtml = renderToStaticMarkup(createElement(BrandMark, { variant: 'tile' }));
    const markLightHtml = renderToStaticMarkup(createElement(BrandMark, { variant: 'tile-light' }));
    const wrappedMarkHtml = renderToStaticMarkup(createElement(KaidaMark));
    for (const html of [markGlyphHtml, markTileHtml, markLightHtml, wrappedMarkHtml]) {
      expect(html).toContain('viewBox="0 0 5.37 5.37"');
      expect(html).toContain(`d="${OWNER_COMPACT_PATH}"`);
      expect(html).not.toContain('30.87 45.64');
    }
    expect(markTileHtml).toContain('fill="#7E71B1"');
    expect(markTileHtml).toContain('fill="#FEFEFE"');
    expect(markLightHtml).toContain('fill="#FEFEFE"');
    expect(markLightHtml).toContain('fill="#7E71B1"');
  });

  it('produces clean public/icons/icon.svg without CorelDRAW DOCTYPE, metadata, scripts, or legacy #9900cc', () => {
    const svgPath = join(ROOT, 'public', 'icons', 'icon.svg');
    expect(existsSync(svgPath)).toBe(true);
    const svg = readFileSync(svgPath, 'utf8');
    expect(svg).not.toMatch(/<!DOCTYPE|<metadata|<script|#9900cc/i);
    expect(svg).toContain('viewBox="0 0 5.37 5.37"');
    expect(svg).toContain('#7E71B1');
    expect(svg).toContain('#FEFEFE');
    expect(svg).toContain('fill-rule="nonzero"');
    expect(svg).toContain(OWNER_COMPACT_PATH);
  });

  it('verifies exact PNG signatures and dimensions for all generated ASTAP icons', async () => {
    const expected = [
      { file: 'favicon-32.png', size: 32, opaque: false },
      { file: 'apple-touch-icon.png', size: 180, opaque: true },
      { file: 'icon-192.png', size: 192, opaque: false },
      { file: 'icon-512.png', size: 512, opaque: false },
      { file: 'icon-maskable-512.png', size: 512, opaque: true },
    ] as const;

    for (const item of expected) {
      const bytes = readFileSync(join(ROOT, 'public', 'icons', item.file));
      expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE), item.file).toBe(true);
      const meta = await sharp(bytes).metadata();
      expect(meta.format, item.file).toBe('png');
      expect(meta.width, item.file).toBe(item.size);
      expect(meta.height, item.file).toBe(item.size);
      if (item.opaque) {
        expect(meta.hasAlpha, item.file).toBe(false);
      }
    }
  });
});

describe('ASTAP rebrand — manifest, copy, palette, direct search route, and boundaries', () => {
  it('declares ASTAP web manifest with #7E71B1 theme color and preserved root identity', () => {
    const data = manifest();
    expect(data).toMatchObject({
      id: '/',
      start_url: '/',
      scope: '/',
      name: 'ASTAP',
      short_name: 'ASTAP',
      display: 'standalone',
      theme_color: '#7E71B1',
    });
  });

  it('contains zero astap.kz domain references anywhere in src/ or public/', () => {
    const files = [
      ...collectFiles(join(ROOT, 'src'), ['.ts', '.tsx', '.css', '.js', '.mjs']),
      ...collectFiles(join(ROOT, 'public'), ['.js', '.svg', '.html', '.json']),
    ];
    const hits: string[] = [];
    for (const file of files) {
      if (/astap\.kz/i.test(readFileSync(file, 'utf8'))) {
        hits.push(relative(ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  it('removes all visible KAIDA copy from buyer/seller RU+KK dictionaries, legal docs, layout, manifest, sw.js, and operator titles', () => {
    for (const [label, dict] of [
      ['buyerRu', buyerRu],
      ['buyerKk', buyerKk],
      ['sellerRu', sellerRu],
      ['sellerKk', sellerKk],
    ] as const) {
      const leaks = Object.entries(dict)
        .filter(([, value]) => /\bkaida\b/i.test(value))
        .map(([k, v]) => `${label}.${k}: ${v}`);
      expect(leaks, label).toEqual([]);
    }

    for (const kind of ['privacy', 'terms'] as const) {
      for (const locale of ['ru', 'kk'] as const) {
        const doc = getLegalDocument(kind, locale);
        const text = [
          doc.title,
          doc.metaTitle,
          doc.metaDescription,
          ...doc.sections.flatMap((s) => [
            s.heading,
            ...(s.paragraphs ?? []),
            ...(s.bullets ?? []).map((b) => `${b.lead ?? ''} ${b.text}`),
            s.after ?? '',
          ]),
        ].join('\n');
        expect(text, `${kind}:${locale}`).toContain('ASTAP');
        expect(text, `${kind}:${locale}`).not.toMatch(/\bKAIDA\b/);
      }
    }

    const layoutSrc = readFileSync(join(ROOT, 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layoutSrc).toContain("applicationName: 'ASTAP'");
    expect(layoutSrc).toContain("title: 'ASTAP'");
    expect(layoutSrc).toContain("themeColor: '#7E71B1'");
    expect(layoutSrc).not.toContain('KAIDA');

    const swSrc = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
    expect(swSrc).toContain("'ASTAP'");
    expect(swSrc).toContain("'kaida-actuality'");
    expect(swSrc).not.toContain("'KAIDA'");

    for (const rel of [
      'src/app/operator/page.tsx',
      'src/app/operator/pilot-access/page.tsx',
      'src/app/operator/reports/page.tsx',
    ]) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(src, rel).toContain('ASTAP');
      expect(src, rel).not.toContain('KAIDA');
    }
  });

  it('removes legacy magenta palette tokens from all active stylesheets (excluding immutable kaida.css)', () => {
    const cssFiles = collectFiles(join(ROOT, 'src'), ['.css']).filter(
      (file) => !file.endsWith(join('src', 'app', 'seller', 'kaida.css')),
    );
    const forbidden = /#9900cc|#7a06a3|#7900a3|#5b0a7a|#f8e5ff|#f6e6fe|#efc7ff|153,\s*0,\s*204/i;
    const violations: string[] = [];
    for (const file of cssFiles) {
      const content = readFileSync(file, 'utf8');
      if (forbidden.test(content)) {
        violations.push(relative(ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });

  it('routes / directly to SearchScreen and redirects /welcome directly to /', () => {
    const homeSrc = readFileSync(join(ROOT, 'src', 'app', '(buyer)', 'page.tsx'), 'utf8');
    expect(homeSrc).toContain('<SearchScreen');
    expect(homeSrc).not.toContain("redirect('/welcome')");
    expect(homeSrc).not.toContain('shouldShowFirstEntry');

    const welcomeSrc = readFileSync(join(ROOT, 'src', 'app', '(buyer)', 'welcome', 'page.tsx'), 'utf8');
    expect(welcomeSrc).toContain("redirect('/')");
    expect(welcomeSrc).not.toContain('FirstEntryScreen');
  });

  it('preserves functional UI icons help-circle and pin in KaidaIcon', () => {
    const helpHtml = renderToStaticMarkup(createElement(KaidaIcon, { name: 'help-circle' }));
    const pinHtml = renderToStaticMarkup(createElement(KaidaIcon, { name: 'pin' }));
    expect(helpHtml).toContain('M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2.2-2.3 3.4');
    expect(pinHtml).toContain('M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z');
  });
});
