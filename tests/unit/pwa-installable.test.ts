import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import manifest from '../../src/app/manifest';
import { buyerRu } from '../../src/i18n/dictionaries/buyer.ru';
import {
  isIosSafariUserAgent,
  resolvePwaInstallMode,
} from '../../src/app/_components/pwa-install';

const ROOT = join(__dirname, '..', '..');
const ICONS_DIR = join(ROOT, 'public', 'icons');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const IOS_SAFARI_IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IOS_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1';
const MAC_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const ANDROID_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

describe('PWA web manifest', () => {
  it('declares required ASTAP installability fields and brand tokens', () => {
    const data = manifest();
    expect(data.id).toBe('/');
    expect(data.start_url).toBe('/');
    expect(data.scope).toBe('/');
    expect(data.name).toBe('ASTAP');
    expect(data.short_name).toBe('ASTAP');
    expect(data.description).toBe(buyerRu['meta.description']);
    expect(data.display).toBe('standalone');
    expect(data.theme_color).toBe('#7E71B1');
    expect(data.background_color).toBe('#FDFBFF');
    expect(data.icons).toEqual([
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
  });
});

describe('PWA brand icons', () => {
  const expectedPngs = [
    { file: 'icon-192.png', width: 192, height: 192, opaque: false },
    { file: 'icon-512.png', width: 512, height: 512, opaque: false },
    { file: 'icon-maskable-512.png', width: 512, height: 512, opaque: true },
    { file: 'apple-touch-icon.png', width: 180, height: 180, opaque: true },
    { file: 'favicon-32.png', width: 32, height: 32, opaque: false },
  ] as const;

  for (const spec of expectedPngs) {
    it(`${spec.file} exists with valid PNG header and ${spec.width}x${spec.height} dimensions`, async () => {
      const filePath = join(ICONS_DIR, spec.file);
      expect(existsSync(filePath)).toBe(true);
      const bytes = readFileSync(filePath);
      expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe('png');
      expect(meta.width).toBe(spec.width);
      expect(meta.height).toBe(spec.height);

      if (spec.opaque) {
        expect(meta.hasAlpha).toBe(false);
        const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        let nonOpaquePixels = 0;
        for (let i = 3; i < data.length; i += info.channels) {
          if (data[i] !== 255) nonOpaquePixels += 1;
        }
        expect(nonOpaquePixels).toBe(0);
      }
    });
  }

  it('keeps icon-maskable-512.png mark strictly inside the inner 62% safe zone', async () => {
    const filePath = join(ICONS_DIR, 'icon-maskable-512.png');
    const { data, info } = await sharp(filePath).raw().toBuffer({ resolveWithObject: true });
    const cx = info.width / 2;
    const cy = info.height / 2;
    let maxDist = 0;
    let markPixels = 0;
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        const idx = (y * info.width + x) * info.channels;
        // Background is #7E71B1 (126, 113, 177); white mark pixels are brighter across channels.
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        if ((r - 126) + (g - 113) + (b - 177) > 36) {
          markPixels += 1;
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (dist > maxDist) maxDist = dist;
        }
      }
    }
    expect(markPixels).toBeGreaterThan(1000);
    expect((maxDist * 2) / info.width).toBeLessThanOrEqual(0.62);
  });

  it('icon.svg preserves the exact approved ASTAP BrandMark path geometry', () => {
    const brandMarkSrc = readFileSync(join(ROOT, 'src', 'app', '_components', 'BrandMark.tsx'), 'utf8');
    const markMatch = brandMarkSrc.match(/export const ASTAP_MARK_PATH =\s*'([^']+)'/);
    expect(markMatch).not.toBeNull();
    const markPath = markMatch![1]!;

    const iconSvgPath = join(ICONS_DIR, 'icon.svg');
    expect(existsSync(iconSvgPath)).toBe(true);
    const svg = readFileSync(iconSvgPath, 'utf8');
    expect(svg).toContain('#7E71B1');
    expect(svg).toContain('#FEFEFE');
    expect(svg).toContain(markPath);
  });
});

describe('Single service worker safety invariant (zero offline cache)', () => {
  it('public/sw.js preserves push + notificationclick and has zero CacheStorage or fetch caching', () => {
    const swPath = join(ROOT, 'public', 'sw.js');
    expect(existsSync(swPath)).toBe(true);
    const sw = readFileSync(swPath, 'utf8');

    expect(sw).toContain("addEventListener('push'");
    expect(sw).toContain("addEventListener('notificationclick'");
    expect(sw).toContain('skipWaiting');
    expect(sw).toContain('clients.claim');

    expect(sw).not.toMatch(/\bcaches\b/i);
    expect(sw).not.toMatch(/\bcacheStorage\b/i);
    expect(sw).not.toMatch(/addEventListener\s*\(\s*['"]fetch['"]/);
    expect(sw).not.toMatch(/\bonfetch\b/i);

    const rootJsFiles = readdirSync(join(ROOT, 'public')).filter((name) => name.endsWith('.js'));
    expect(rootJsFiles).toEqual(['sw.js']);
  });
});

describe('PWA install state machine', () => {
  it('hides install row when running in standalone mode or already installed', () => {
    expect(resolvePwaInstallMode({
      standalone: true,
      installed: false,
      hasDeferredPrompt: true,
      userAgent: ANDROID_CHROME_UA,
    })).toBe('hidden');

    expect(resolvePwaInstallMode({
      standalone: true,
      installed: false,
      hasDeferredPrompt: false,
      userAgent: IOS_SAFARI_IPHONE_UA,
    })).toBe('hidden');

    expect(resolvePwaInstallMode({
      standalone: false,
      installed: true,
      hasDeferredPrompt: true,
      userAgent: ANDROID_CHROME_UA,
    })).toBe('hidden');
  });

  it('shows native prompt mode when beforeinstallprompt is available', () => {
    expect(resolvePwaInstallMode({
      standalone: false,
      installed: false,
      hasDeferredPrompt: true,
      userAgent: ANDROID_CHROME_UA,
    })).toBe('prompt');
  });

  it('shows iOS Safari instructions honestly for iPhone and iPadOS Safari only', () => {
    expect(isIosSafariUserAgent(IOS_SAFARI_IPHONE_UA)).toBe(true);
    expect(isIosSafariUserAgent(MAC_SAFARI_UA, 5)).toBe(true);
    expect(isIosSafariUserAgent(MAC_SAFARI_UA, 0)).toBe(false);
    expect(isIosSafariUserAgent(IOS_CHROME_UA)).toBe(false);
    expect(isIosSafariUserAgent(ANDROID_CHROME_UA)).toBe(false);

    expect(resolvePwaInstallMode({
      standalone: false,
      installed: false,
      hasDeferredPrompt: false,
      userAgent: IOS_SAFARI_IPHONE_UA,
    })).toBe('ios-instructions');
  });

  it('stays cleanly hidden on unsupported browsers with no deferred prompt', () => {
    expect(resolvePwaInstallMode({
      standalone: false,
      installed: false,
      hasDeferredPrompt: false,
      userAgent: ANDROID_CHROME_UA,
    })).toBe('hidden');

    expect(resolvePwaInstallMode({
      standalone: false,
      installed: false,
      hasDeferredPrompt: false,
      userAgent: MAC_SAFARI_UA,
      maxTouchPoints: 0,
    })).toBe('hidden');
  });
});
