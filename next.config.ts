import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const nextConfig: NextConfig = {
  // `next build` also writes .next/standalone: a self-contained server.js the Dockerfile runs.
  output: 'standalone',
  // Lets the dev server be opened on 127.0.0.1 as well as localhost (e.g. in embedded browsers).
  allowedDevOrigins: ['127.0.0.1'],
  experimental: {
    // Documents go to S3 straight from the browser. Only the fallback upload (4 MB) passes through a server function.
    serverActions: { bodySizeLimit: '5mb' },
  },
  logging: {
    // Logs every server fetch with its cache status, so Concore calls are visible in `npm run dev`.
    fetches: { fullUrl: true },
  },
};

// Translations: the locale and messages per request come from src/i18n/request.ts.
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export default withNextIntl(nextConfig);
