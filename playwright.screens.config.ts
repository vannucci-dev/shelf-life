import { defineConfig } from '@playwright/test';
import { FAKE_SUPABASE_URL } from './e2e/backend/fakeBackend';

const PORT = 4175;

/**
 * Screen captures for comparing the app with the design canvas (design §11.4).
 * Same fake-Supabase build as the mobile-backend E2E project, at the boards' 390 × 844.
 * Not part of CI: the captures are for review, not pixel tests.
 */
export default defineConfig({
  testDir: './e2e/screens',
  testMatch: '**/*.screens.ts',
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    hasTouch: true,
    trace: 'off',
  },
  webServer: {
    command:
      `vite build --outDir dist-screens --emptyOutDir && ` +
      `vite preview --outDir dist-screens --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: FAKE_SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_e2e',
      VITE_AUTH_EMAIL_CODE: 'true',
    },
  },
});
