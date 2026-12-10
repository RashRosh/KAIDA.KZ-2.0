import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// DR-1 (docs/slices/design-radii-operator-tabs): guards the 3-step radius scale (4/6/10/14 px, PO 2026-12-10)
// across src/app/** CSS stylesheets so oversized 16–28px bubbles and non-circular 999px pills do not creep back.

const APP_ROOT = join(process.cwd(), 'src', 'app');

function walkCss(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCss(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out.sort();
}

// Selectors legitimately circular (camera viewfinder controls, pagination dots, radio/switch knobs, spinners).
const CIRCULAR_ALLOWLIST = /(?:^|[\s,>])(?:\.vfbtn|\.shutter(?:\.idle i)?|\.dot|\.recdot|\.rd|\.sw|\.spin|\.blob|\.report-success|\.photoDot|\.activeDot)(?:$|[\s,:.[>])/;
const PILL_999_ALLOWLIST = /(?:--radius-full|\.dot|\.activeDot|\.photoDot|\.sw)/;

describe('DR-1 shape radii invariant across src/app/**/*.css', () => {
  const cssFiles = walkCss(APP_ROOT);

  it('defines the 4/6/10/14px semantic radius tokens in globals.css and kaida.css', () => {
    const globals = readFileSync(join(APP_ROOT, 'globals.css'), 'utf8');
    expect(globals).toContain('--radius-tag: 4px;');
    expect(globals).toContain('--radius-control: 6px;');
    expect(globals).toContain('--radius-card: 10px;');
    expect(globals).toContain('--radius-sheet: 14px;');

    const kaida = readFileSync(join(APP_ROOT, 'seller', 'kaida.css'), 'utf8');
    expect(kaida).toContain('--radius-tag:4px');
    expect(kaida).toContain('--radius-control:6px');
    expect(kaida).toContain('--radius-card:10px');
    expect(kaida).toContain('--radius-sheet:14px');
  });

  it('forbids oversized (>14px) border-radius values outside circular camera/icon allowlist', () => {
    const violations: string[] = [];
    for (const file of cssFiles) {
      const rel = relative(process.cwd(), file).replace(/\\/g, '/');
      const raw = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
      for (const match of raw.matchAll(ruleRe)) {
        const selector = match[1]!.trim();
        const body = match[2]!;
        if (CIRCULAR_ALLOWLIST.test(selector)) continue;
        for (const decl of body.matchAll(/border-radius\s*:\s*([^;]+)/gi)) {
          const val = decl[1]!.trim();
          for (const pxMatch of val.matchAll(/(\d+(?:\.\d+)?)px/gi)) {
            const px = Number(pxMatch[1]);
            if (px > 14 && px !== 999) {
              violations.push(`${rel}: ${selector} -> border-radius: ${val}`);
            }
          }
          if (/\b999px\b/i.test(val) && !PILL_999_ALLOWLIST.test(selector)) {
            violations.push(`${rel}: ${selector} -> border-radius: ${val}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('styles operator report .tabs with an explicit active indicator', () => {
    const reportCss = readFileSync(join(APP_ROOT, '_components', 'report.css'), 'utf8');
    expect(reportCss).toMatch(/\.report-flow\s+\.tabs\b/);
    expect(reportCss).toMatch(/\.report-flow\s+\.tabs\s+\.btn-g\[aria-pressed=?["']?true["']?\]/);
  });
});
