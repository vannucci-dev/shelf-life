/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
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
