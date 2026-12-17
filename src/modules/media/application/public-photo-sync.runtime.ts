import { Client } from 'pg';
import { getDatabase, type Database } from '../../../db/client';
import { readPhotoStorageDirectory } from '../config/photo-storage.config';
import {
  PUBLIC_PHOTO_RECONNECT_DELAY_MS,
  PUBLIC_PHOTO_SIGNAL_DEBOUNCE_MS,
  PUBLIC_PHOTO_SYNC_CHANNEL,
  PUBLIC_PHOTO_SYNC_INTERVAL_MS,
  publicPhotoDirectoryOverlaps,
  readPublicPhotoDirectory,
} from '../config/public-photos.config';
import { syncPublicPhotos } from './sync-public-photos';

// perf-photos §3.2: when the public photo directory is re-synced inside the one application process — at start, after a
// database signal (LISTEN, debounced), every minute as a safety net, and right after a lost LISTEN connection is back.
// Runs never overlap; a request during a run causes exactly one more run after it, so the result always converges to
// the database state.

export type PublicPhotoSync = {
  // Resolves when no run is in progress or queued.
  idle(): Promise<void>;
  stop(): Promise<void>;
};

export type PublicPhotoSyncOptions = {
  connectionString: string;
  database: Pick<Database, 'selectDistinct'>;
  sourceDirectory: string;
  publicDirectory: string;
  intervalMs?: number;
  debounceMs?: number;
  reconnectDelayMs?: number;
};

export function createPublicPhotoSync(options: PublicPhotoSyncOptions): PublicPhotoSync {
  const intervalMs = options.intervalMs ?? PUBLIC_PHOTO_SYNC_INTERVAL_MS;
  const debounceMs = options.debounceMs ?? PUBLIC_PHOTO_SIGNAL_DEBOUNCE_MS;
  const reconnectDelayMs = options.reconnectDelayMs ?? PUBLIC_PHOTO_RECONNECT_DELAY_MS;
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let debounce: NodeJS.Timeout | null = null;
  let reconnect: NodeJS.Timeout | null = null;
  let client: Client | null = null;

  const runOnce = async () => {
    try {
      await syncPublicPhotos(options);
    } catch {
      console.error('Public photo sync failed');
    }
  };

  const request = () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = (async () => {
      do {
        again = false;
        await runOnce();
      } while (again && !stopped);
      running = null;
    })();
  };

  const signal = () => {
    if (stopped || debounce) return;
    debounce = setTimeout(() => {
      debounce = null;
      request();
    }, debounceMs);
    debounce.unref();
  };

  const scheduleReconnect = () => {
    if (stopped || reconnect) return;
    reconnect = setTimeout(() => {
      reconnect = null;
      void listen();
    }, reconnectDelayMs);
    reconnect.unref();
  };

  const listen = async () => {
    if (stopped) return;
    const next = new Client({ connectionString: options.connectionString });
    let lost = false;
    const onLost = () => {
      if (lost) return;
      lost = true;
      if (client === next) client = null;
      next.end().catch(() => undefined);
      if (!stopped) console.error('Public photo sync: database signal connection lost');
      scheduleReconnect();
    };
    next.on('error', onLost);
    next.on('end', onLost);
    next.on('notification', (message) => {
      if (message.channel === PUBLIC_PHOTO_SYNC_CHANNEL) signal();
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${PUBLIC_PHOTO_SYNC_CHANNEL}`);
    } catch {
      onLost();
      return;
    }
    if (stopped || lost) {
      await next.end().catch(() => undefined);
      return;
    }
    client = next;
    // Changes made while no connection listened are caught by this run.
    request();
  };

  const timer = setInterval(request, intervalMs);
  timer.unref();
  request();
  void listen();

  return {
    async idle() {
      while (running || debounce) {
        if (running) await running;
        else await new Promise((resolve) => setTimeout(resolve, debounceMs));
      }
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (debounce) clearTimeout(debounce);
      if (reconnect) clearTimeout(reconnect);
      debounce = null;
      reconnect = null;
      const current = client;
      client = null;
      if (current) await current.end().catch(() => undefined);
      if (running) await running;
    },
  };
}

const runtime = globalThis as typeof globalThis & { __kaidaPublicPhotoSync?: PublicPhotoSync };

// Started from instrumentation.ts. Without PUBLIC_PHOTO_DIR nothing starts: no directory, no LISTEN connection.
export function startPublicPhotoSync(env: Readonly<Record<string, string | undefined>> = process.env) {
  const publicDirectory = readPublicPhotoDirectory(env);
  const connectionString = env.DATABASE_URL;
  if (!publicDirectory || !connectionString || runtime.__kaidaPublicPhotoSync) return;
  const sourceDirectory = readPhotoStorageDirectory(env);
  if (publicPhotoDirectoryOverlaps(sourceDirectory, publicDirectory)) {
    console.error('Public photo sync is off: PUBLIC_PHOTO_DIR must not be PHOTO_STORAGE_DIR or nested with it');
    return;
  }
  runtime.__kaidaPublicPhotoSync = createPublicPhotoSync({ connectionString, database: getDatabase(), sourceDirectory, publicDirectory });
}
