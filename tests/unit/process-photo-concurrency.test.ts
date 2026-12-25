import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PhotoRejectedError } from '../../src/modules/media/contracts/photo.contract';
import { createPhotoConcurrencyLimiter, processPhoto } from '../../src/modules/media/processing/process-photo';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('PH5 processPhoto single-decode & bounded FIFO concurrency', () => {
  it('applies EXIF orientation, strips EXIF/GPS metadata, and produces exact display & thumb WebP dimensions', async () => {
    // 2000x1200 landscape JPEG tagged with Orientation=6 (90° CW) and GPS EXIF → becomes 1200x2000 portrait,
    // resized to display 960x1600 and thumb 288x480 with all metadata stripped.
    const orientedJpeg = await sharp({
      create: { width: 2000, height: 1200, channels: 3, background: { r: 210, g: 95, b: 40 } },
    })
      .withMetadata({
        orientation: 6,
        exif: {
          IFD0: { Make: 'KAIDA-TEST' },
          IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' },
        },
      })
      .jpeg({ quality: 85 })
      .toBuffer();

    const processed = await processPhoto(orientedJpeg);
    expect(processed.width).toBe(960);
    expect(processed.height).toBe(1600);

    const displayMeta = await sharp(processed.display).metadata();
    const thumbMeta = await sharp(processed.thumb).metadata();
    expect(displayMeta.format).toBe('webp');
    expect(displayMeta.width).toBe(960);
    expect(displayMeta.height).toBe(1600);
    expect(displayMeta.exif).toBeUndefined();

    expect(thumbMeta.format).toBe('webp');
    expect(thumbMeta.width).toBe(288);
    expect(thumbMeta.height).toBe(480);
    expect(thumbMeta.exif).toBeUndefined();
  });

  it('caps active jobs at maxConcurrent in FIFO order and rejects overflow with PHOTO_PROCESSOR_BUSY', async () => {
    const limiter = createPhotoConcurrencyLimiter({ maxConcurrent: 2, maxQueue: 2 });
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const started: number[] = [];
    let active = 0;
    let peak = 0;

    const run = (index: number) => limiter.run(async () => {
      started.push(index);
      active += 1;
      peak = Math.max(peak, active);
      await gates[index]!.promise;
      active -= 1;
      return index;
    });

    const p0 = run(0);
    const p1 = run(1);
    const p2 = run(2);
    const p3 = run(3);

    // 2 active + 2 queued = full; 5th caller must reject immediately with PHOTO_PROCESSOR_BUSY.
    await expect(limiter.run(async () => 4)).rejects.toMatchObject({
      name: 'PhotoRejectedError',
      code: 'PHOTO_PROCESSOR_BUSY',
    });
    expect(started).toEqual([0, 1]);
    expect(peak).toBe(2);

    gates[0]!.resolve();
    await expect(p0).resolves.toBe(0);
    expect(started).toEqual([0, 1, 2]);

    gates[1]!.resolve();
    await expect(p1).resolves.toBe(1);
    expect(started).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);

    gates[2]!.resolve();
    gates[3]!.resolve();
    await expect(Promise.all([p2, p3])).resolves.toEqual([2, 3]);
  });

  it('processes 5 parallel large images cleanly under the bounded concurrency guard', async () => {
    const largeJpeg = await sharp({
      create: { width: 3200, height: 2400, channels: 3, background: { r: 60, g: 130, b: 190 } },
    }).jpeg({ quality: 80 }).toBuffer();

    const results = await Promise.all(Array.from({ length: 5 }, () => processPhoto(largeJpeg)));
    for (const item of results) {
      expect(item.width).toBe(1600);
      expect(item.height).toBe(1200);
      expect(item.display.byteLength).toBeGreaterThan(0);
      expect(item.thumb.byteLength).toBeGreaterThan(0);
    }

    // Confirm sharp cache & concurrency settings match PH5 OOM protection.
    expect(sharp.concurrency()).toBe(1);
    expect(sharp.cache()).toMatchObject({
      memory: { max: 0 },
      files: { max: 0 },
      items: { max: 0 },
    });
  });

  it('throws PhotoRejectedError(PHOTO_PROCESSOR_BUSY) as a typed PhotoRejectedError', async () => {
    const limiter = createPhotoConcurrencyLimiter({ maxConcurrent: 1, maxQueue: 0 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    try {
      await limiter.run(async () => undefined);
      expect.unreachable('expected PHOTO_PROCESSOR_BUSY');
    } catch (error) {
      expect(error).toBeInstanceOf(PhotoRejectedError);
      expect((error as PhotoRejectedError).code).toBe('PHOTO_PROCESSOR_BUSY');
    } finally {
      gate.resolve();
      await first;
    }
  });
});
