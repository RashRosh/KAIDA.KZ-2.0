import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
    ];
  },
  // Opt-in local build settings for the measured low-memory host; default CI build is unchanged.
  ...(process.env.KAIDA_LOW_MEMORY_BUILD === '1' ? { experimental: { cpus: 1, webpackMemoryOptimizations: true } } : {}),
};

export default nextConfig;
