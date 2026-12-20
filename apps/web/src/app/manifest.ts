import type { MetadataRoute } from 'next';

/** Lets a phone or computer keep FAITH on its home screen with the right name and icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FAITH', short_name: 'FAITH', start_url: '/', display: 'standalone', background_color: '#000000', theme_color: '#000000',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
