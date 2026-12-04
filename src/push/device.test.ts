import { describe, expect, it } from 'vitest';
import { isAppleMobile, pushAvailability } from './device';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

function fakeWindow({
  userAgent,
  touchPoints = 5,
  push = false,
  standalone = false,
}: {
  userAgent: string;
  touchPoints?: number;
  push?: boolean;
  standalone?: boolean;
}) {
  const navigator: Record<string, unknown> = { userAgent, maxTouchPoints: touchPoints };
  if (push) navigator.serviceWorker = {};
  const win: Record<string, unknown> = {
    navigator,
    matchMedia: (query: string) => ({ matches: standalone && query.includes('standalone') }),
  };
  if (push) {
    win.PushManager = class {};
    win.Notification = class {};
  }
  return win as unknown as Window;
}

describe('pushAvailability', () => {
  it('asks iPhone Safari users to add the app to the Home Screen first', () => {
    expect(pushAvailability(fakeWindow({ userAgent: IPHONE }))).toBe('needs_install');
  });

  it('is available in the installed iPhone app', () => {
    expect(pushAvailability(fakeWindow({ userAgent: IPHONE, push: true, standalone: true }))).toBe(
      'available',
    );
  });

  it('treats an iPad that reports itself as a Mac like an iPhone', () => {
    expect(isAppleMobile({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 })).toBe(false);
    expect(pushAvailability(fakeWindow({ userAgent: IPAD_AS_MAC }))).toBe('needs_install');
  });

  it('is available in Android browsers and unsupported where push is missing', () => {
    expect(pushAvailability(fakeWindow({ userAgent: ANDROID, push: true }))).toBe('available');
    expect(pushAvailability(fakeWindow({ userAgent: ANDROID }))).toBe('unsupported');
  });

  it('is unsupported in an installed iPhone app on an iOS too old for push', () => {
    expect(pushAvailability(fakeWindow({ userAgent: IPHONE, standalone: true }))).toBe(
      'unsupported',
    );
  });
});
