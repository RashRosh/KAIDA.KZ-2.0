import sharp, { type Metadata } from 'sharp';
import {
  PHOTO_ACCEPTED_FORMATS,
  PHOTO_DISPLAY_LONG_SIDE_PX,
  PHOTO_MAX_INPUT_PIXELS,
  PHOTO_MAX_UPLOAD_BYTES,
  PHOTO_MIN_SHORT_SIDE_PX,
  PHOTO_PROCESS_MAX_CONCURRENT,
  PHOTO_PROCESS_MAX_QUEUE,
  PHOTO_THUMB_LONG_SIDE_PX,
} from '../config/photo-limits';
import { PhotoRejectedError } from '../contracts/photo.contract';

// PH5 OOM protection on 4 GB VPS: disable libvips persistent buffer/file cache and cap worker threads per job.
sharp.cache(false);
sharp.concurrency(1);

export type ProcessedPhoto = {
  display: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
};

export type PhotoConcurrencyLimiter = {
  run<T>(task: () => Promise<T>): Promise<T>;
};

export function createPhotoConcurrencyLimiter(options: {
  maxConcurrent: number;
  maxQueue: number;
}): PhotoConcurrencyLimiter {
  const maxConcurrent = Math.max(1, options.maxConcurrent);
  const maxQueue = Math.max(0, options.maxQueue);
  let active = 0;
  const waiting: Array<() => void> = [];

  function release(): void {
    active -= 1;
    const next = waiting.shift();
    if (next) {
      active += 1;
      next();
    }
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= maxConcurrent) {
        if (waiting.length >= maxQueue) {
          throw new PhotoRejectedError('PHOTO_PROCESSOR_BUSY');
        }
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
        });
      } else {
        active += 1;
      }
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}

const defaultPhotoLimiter = createPhotoConcurrencyLimiter({
  maxConcurrent: PHOTO_PROCESS_MAX_CONCURRENT,
  maxQueue: PHOTO_PROCESS_MAX_QUEUE,
});

// Re-encodes an uploaded image. sharp drops every metadata block (EXIF with GPS, XMP, ICC comments) unless asked to
// keep it, so the stored variants never carry where or on what the photo was taken. The original is not kept.
// Single decode: decode and orient once into a bounded display-sized raw sRGB buffer (~5.7-10.2 MB), then encode both
// display and thumb WebP variants from that compact buffer to avoid double decoding 50 MP inputs on a 4 GB server.
export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  if (input.byteLength > PHOTO_MAX_UPLOAD_BYTES) throw new PhotoRejectedError('PHOTO_TOO_LARGE');

  return defaultPhotoLimiter.run(async () => {
    let metadata: Metadata;
    try {
      metadata = await sharp(input, { limitInputPixels: PHOTO_MAX_INPUT_PIXELS }).metadata();
    } catch {
      throw new PhotoRejectedError('PHOTO_UNSUPPORTED_TYPE');
    }
    if (!metadata.format || !(PHOTO_ACCEPTED_FORMATS as readonly string[]).includes(metadata.format)) {
      throw new PhotoRejectedError('PHOTO_UNSUPPORTED_TYPE');
    }
    if (!metadata.width || !metadata.height) throw new PhotoRejectedError('PHOTO_UNSUPPORTED_TYPE');
    if (Math.min(metadata.width, metadata.height) < PHOTO_MIN_SHORT_SIDE_PX) {
      throw new PhotoRejectedError('PHOTO_TOO_SMALL');
    }

    try {
      const decoded = await sharp(input, { limitInputPixels: PHOTO_MAX_INPUT_PIXELS })
        .rotate()
        .resize({ width: PHOTO_DISPLAY_LONG_SIDE_PX, height: PHOTO_DISPLAY_LONG_SIDE_PX, fit: 'inside', withoutEnlargement: true })
        .toColorspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });

      const rawInput = {
        raw: {
          width: decoded.info.width,
          height: decoded.info.height,
          channels: decoded.info.channels,
        },
      } as const;

      const [display, thumb] = await Promise.all([
        sharp(decoded.data, rawInput)
          .webp({ quality: 82 })
          .toBuffer(),
        sharp(decoded.data, rawInput)
          .resize({ width: PHOTO_THUMB_LONG_SIDE_PX, height: PHOTO_THUMB_LONG_SIDE_PX, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer(),
      ]);

      return { display, thumb, width: decoded.info.width, height: decoded.info.height };
    } catch {
      throw new PhotoRejectedError('PHOTO_UNSUPPORTED_TYPE');
    }
  });
}
