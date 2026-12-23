import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { resolve } from 'node:path';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
const api = process.env.INTERNAL_API_URL ?? 'http://localhost:4000';
const dev = process.env.NODE_ENV !== 'production';

/**
 * Live features open two kinds of connections from the browser: the API's own socket (chat,
 * presence) and the media server (LiveKit Cloud, or a self-hosted server named in MEDIA_ORIGIN).
 */
const apiSocket = api.replace(/^http/, 'ws');
const media = ['wss://*.livekit.cloud', 'https://*.livekit.cloud', ...(process.env.MEDIA_ORIGIN ?? '').split(/[\s,]+/).filter(Boolean)];
const live = [apiSocket, ...media, ...(dev ? ['ws:', 'http://localhost:*', 'http://127.0.0.1:*'] : [])].join(' ');

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // Paid video under DRM uploads straight from the browser to the provider's S3 storage.
  `connect-src 'self' https://*.amazonaws.com ${live}`,
  // The DRM provider's player, which alone holds the decryption path.
  "frame-src https://player.vdocipher.com",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const config: NextConfig = {
  // Development only: the Android emulator's name for this computer, to try the site inside the app.
  allowedDevOrigins: ['10.0.2.2'],
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: resolve(__dirname, '../..'),
  turbopack: { root: resolve(__dirname, '../..') },
  images: { formats: ['image/avif', 'image/webp'] },
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${api}/v1/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        // Calls and broadcasts need the camera, microphone and screen, for this site only.
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), picture-in-picture=(self), geolocation=()' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      ],
    }];
  },
};

export default withNextIntl(config);
