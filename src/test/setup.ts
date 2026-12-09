import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// Routes live in the URL; start each test on the inventory. Home (`/`) is tested on purpose.
beforeEach(() => {
  window.history.replaceState(null, '', '/inventory');
});

afterEach(() => {
  cleanup();
});

// The service worker module is virtual and only exists inside a Vite build.
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [false, () => {}],
    offlineReady: [false, () => {}],
    updateServiceWorker: async () => {},
  }),
}));
