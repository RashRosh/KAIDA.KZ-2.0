import type { MetadataRoute } from 'next';
import { buyerRu } from '@/i18n/dictionaries/buyer.ru';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    start_url: '/',
    scope: '/',
    name: 'ASTAP',
    short_name: 'ASTAP',
    description: buyerRu['meta.description'],
    display: 'standalone',
    background_color: '#F3F5F8',
    theme_color: '#9900CC',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
