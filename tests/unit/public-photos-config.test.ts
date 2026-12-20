import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { checkRuntimeEnvironment, hasErrors } from '../../ops/deployment/preflight-rules';
import { publicPhotoDirectoryOverlaps, readPublicPhotoDirectory } from '../../src/modules/media/config/public-photos.config';

// perf-photos (docs/slices/perf-photos/SLICE_CONTRACT.md): the public copies are off unless configured, and the
// preflight refuses a public directory that is the original photo directory or nested with it (acceptance 1, 8).
const runtime = {
  DATABASE_URL: 'postgresql://kaida_deploy:Zx81Qw2Lm9Pr4Tn7Vb3k@postgres:5432/kaida_deploy',
  IDENTITY_OTP_HMAC_SECRET_HEX: 'a'.repeat(64),
  IDENTITY_COOKIE_SECURE: 'true',
  PHOTO_STORAGE_DIR: '/data/photos',
  OTP_DELIVERY_MODE: 'telegram',
  TELEGRAM_BOT_TOKEN: '123456789:AAH_preflight_token_000000000000',
  TELEGRAM_BOT_USERNAME: 'kaida_auth_bot',
  TELEGRAM_BOT_WEBHOOK_SECRET: 'w'.repeat(40),
};

function publicDirError(env: Record<string, string | undefined>) {
  return checkRuntimeEnvironment(env).some((finding) => finding.level === 'error' && finding.code === 'public-photos-dir');
}

describe('perf-photos: PUBLIC_PHOTO_DIR', () => {
  it('is off when not set or empty and resolves a configured path across platforms', () => {
    const nativeDir = join(tmpdir(), 'kaida-public-photos');
    expect(readPublicPhotoDirectory({})).toBeNull();
    expect(readPublicPhotoDirectory({ PUBLIC_PHOTO_DIR: '' })).toBeNull();
    expect(readPublicPhotoDirectory({ PUBLIC_PHOTO_DIR: '  ' })).toBeNull();
    expect(readPublicPhotoDirectory({ PUBLIC_PHOTO_DIR: nativeDir })).toBe(nativeDir);

    const posixConfigured = readPublicPhotoDirectory({ PUBLIC_PHOTO_DIR: '/data/public-photos' });
    expect(posixConfigured).not.toBeNull();
    expect(isAbsolute(posixConfigured!)).toBe(true);
    expect(posixConfigured!.replaceAll('\\', '/').endsWith('/data/public-photos')).toBe(true);
  });

  it('separate directories do not overlap', () => {
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/public-photos')).toBe(false);
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/photos-public')).toBe(false);
    expect(publicPhotoDirectoryOverlaps('/srv/a/photos', '/srv/b')).toBe(false);
  });

  it('the same, nested or containing directory overlaps', () => {
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/photos')).toBe(true);
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/photos/')).toBe(true);
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/photos/public')).toBe(true);
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data')).toBe(true);
    expect(publicPhotoDirectoryOverlaps('/data/photos', '/data/other/../photos/x')).toBe(true);
  });
});

describe('perf-photos: deployment preflight', () => {
  it('accepts a separate public directory and its absence', () => {
    expect(hasErrors(checkRuntimeEnvironment({ ...runtime, PUBLIC_PHOTO_DIR: '/data/public-photos' }))).toBe(false);
    expect(hasErrors(checkRuntimeEnvironment(runtime))).toBe(false);
  });

  it.each([
    ['the photo directory itself', '/data/photos'],
    ['a directory inside the photo directory', '/data/photos/public'],
    ['a directory containing the photo directory', '/data'],
  ])('refuses %s', (_name, publicDirectory) => {
    expect(publicDirError({ ...runtime, PUBLIC_PHOTO_DIR: publicDirectory })).toBe(true);
  });
});

describe('perf-photos: start of the sync (AC1)', () => {
  const runtimeState = globalThis as typeof globalThis & { __kaidaPublicPhotoSync?: unknown };

  it('starts nothing without PUBLIC_PHOTO_DIR: no directory, no LISTEN connection', async () => {
    const { startPublicPhotoSync } = await import('../../src/modules/media/application/public-photo-sync.runtime');
    const directory = await mkdtemp(join(tmpdir(), 'kaida-public-off-'));
    try {
      startPublicPhotoSync({ DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none', PHOTO_STORAGE_DIR: join(directory, 'photos') });
      startPublicPhotoSync({ DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none', PUBLIC_PHOTO_DIR: '  ' });
      expect(runtimeState.__kaidaPublicPhotoSync).toBeUndefined();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses to start when PUBLIC_PHOTO_DIR overlaps PHOTO_STORAGE_DIR', async () => {
    const { startPublicPhotoSync } = await import('../../src/modules/media/application/public-photo-sync.runtime');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const directory = await mkdtemp(join(tmpdir(), 'kaida-public-overlap-'));
    try {
      startPublicPhotoSync({
        DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none',
        PHOTO_STORAGE_DIR: directory,
        PUBLIC_PHOTO_DIR: join(directory, 'public'),
      });
      expect(runtimeState.__kaidaPublicPhotoSync).toBeUndefined();
      expect(errors).toHaveBeenCalledOnce();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      errors.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
