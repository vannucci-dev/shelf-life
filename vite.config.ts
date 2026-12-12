/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);
const OCR_VERSION: string = (
  JSON.parse(readFileSync(require.resolve('tesseract.js/package.json'), 'utf8')) as {
    version: string;
  }
).version;

/**
 * On-device date reading (src/ocr/deviceOcr.ts) serves Tesseract from our own
 * origin at /ocr/<version>/, not a CDN: the worker, the LSTM-only WebAssembly
 * cores (the worker picks relaxed-SIMD, SIMD or plain by what the phone
 * supports) and the compact English model. They load only when a date photo
 * is read, so they stay out of the app bundle and the precache.
 */
function ocrAssets(): Plugin {
  const pkg = (name: string) => dirname(require.resolve(`${name}/package.json`));
  const files: Record<string, string> = {
    'worker.min.js': join(pkg('tesseract.js'), 'dist/worker.min.js'),
    'eng.traineddata.gz': join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'),
  };
  for (const core of ['', '-simd', '-relaxedsimd']) {
    const name = `tesseract-core${core}-lstm.wasm.js`;
    files[name] = join(pkg('tesseract.js-core'), name);
  }
  const prefix = `/ocr/${OCR_VERSION}/`;
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.startsWith(prefix) && files[req.url.slice(prefix.length)];
        if (!file) return next();
        res.setHeader(
          'Content-Type',
          file.endsWith('.gz') ? 'application/octet-stream' : 'text/javascript',
        );
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(files)) {
        this.emitFile({
          type: 'asset',
          fileName: `ocr/${OCR_VERSION}/${name}`,
          source: readFileSync(file),
        });
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  define: { __OCR_VERSION__: JSON.stringify(OCR_VERSION) },
  plugins: [
    react(),
    ocrAssets(),
    // `npm run dev:phone` serves over HTTPS on your network, because phones only
    // allow the camera on secure origins. The certificate is self-signed.
    mode === 'phone' && basicSsl(),
    VitePWA({
      // Prompt the user before activating a new service worker, so an update
      // never reloads the page under them mid-edit.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Shelf Life',
        short_name: 'Shelf Life',
        description: "Track what's in your fridge, freezer, pantry and spice rack.",
        lang: 'en-GB',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#2f6b4f',
        background_color: '#f7f5ef',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache the app shell so the app opens with no connection (Req 7.2).
        // The wasm is the barcode reader for browsers without BarcodeDetector (iOS), so scanning works offline.
        // The woff2 is Plus Jakarta Sans, self-hosted so the app looks the same offline (design §11.1).
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,wasm,woff2}'],
        // Tesseract (about 12 MB with all three cores) is fetched on first use instead,
        // then kept by the runtime cache below; its model is kept in IndexedDB.
        globIgnores: ['ocr/**'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/ocr/') && url.pathname.endsWith('.js'),
            handler: 'CacheFirst',
            options: { cacheName: 'ocr', expiration: { maxEntries: 8 } },
          },
        ],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        // Push and notification-tap handlers (task 14), from public/push-sw.js.
        importScripts: ['push-sw.js'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts', 'eval/**/*.test.ts'],
    css: false,
  },
}));
