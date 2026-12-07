import { defineConfig, devices } from '@playwright/test';
import { FAKE_SUPABASE_URL } from './e2e/backend/fakeBackend';

const PORT = 4173;
/** A second build that talks to a fake Supabase, which the backend specs answer with `page.route`. */
const BACKEND_PORT = 4174;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: 'backend/**',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}` },
    },
    // The app is mobile-first, so every flow is also checked on a phone viewport.
    {
      name: 'mobile-chromium',
      testIgnore: 'backend/**',
      use: { ...devices['Pixel 7'], baseURL: `http://localhost:${PORT}` },
    },
    // Signed-in flows against a fake backend: sync, barcode lookup, photo reading and recipes (task 18).
    // Claude, Open Food Facts and push are never called; the fake answers for our edge functions.
    {
      name: 'mobile-backend',
      testMatch: 'backend/**/*.spec.ts',
      use: { ...devices['Pixel 7'], baseURL: `http://localhost:${BACKEND_PORT}` },
    },
  ],
  // E2E runs against production builds, because the service worker only exists there.
  webServer: [
    {
      command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command:
        `vite build --outDir dist-e2e-backend --emptyOutDir && ` +
        `vite preview --outDir dist-e2e-backend --port ${BACKEND_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${BACKEND_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        VITE_SUPABASE_URL: FAKE_SUPABASE_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_e2e',
        VITE_AUTH_EMAIL_CODE: 'true',
      },
    },
  ],
});
