/**
 * The browser's side of Web Push (task 14), behind a small interface so the
 * screens can be tested without a service worker.
 */

/**
 * - `available`: this browser can subscribe.
 * - `needs_install`: iPhone or iPad Safari, which only offers push to apps
 *   added to the Home Screen (iOS 16.4 and later).
 * - `unsupported`: no push here at all.
 */
export type PushAvailability = 'available' | 'needs_install' | 'unsupported';

export type PushPermission = 'default' | 'granted' | 'denied';

/** What the server needs to reach this device. */
export interface DeviceSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushDevice {
  availability(): PushAvailability;
  permission(): PushPermission;
  /** Must be called straight from a tap: iOS refuses the prompt otherwise. */
  requestPermission(): Promise<PushPermission>;
  /** This device's current subscription, or null. */
  current(): Promise<DeviceSubscription | null>;
  /** Subscribes with the server's VAPID public key, reusing a matching subscription. */
  subscribe(publicKey: string): Promise<DeviceSubscription>;
  /** Drops this device's subscription. Resolves to its endpoint, or null if there was none. */
  unsubscribe(): Promise<string | null>;
}

export function isAppleMobile(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): boolean {
  // iPadOS reports itself as a Mac; touch support gives it away.
  return (
    /iPad|iPhone|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
  );
}

export function isInstalled(win: Window): boolean {
  return (
    win.matchMedia?.('(display-mode: standalone)').matches === true ||
    (win.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushAvailability(win: Window): PushAvailability {
  if ('serviceWorker' in win.navigator && 'PushManager' in win && 'Notification' in win) {
    return 'available';
  }
  return isAppleMobile(win.navigator) && !isInstalled(win) ? 'needs_install' : 'unsupported';
}

function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((byte, i) => byte === b[i]);
}

function toDeviceSubscription(subscription: PushSubscription): DeviceSubscription {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error('The browser returned an incomplete push subscription');
  }
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

/** The service worker registration, or an error when none appears (dev server, private mode). */
async function registration(win: Window): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The app’s service worker is not running')), 10_000);
  });
  try {
    return await Promise.race([win.navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createBrowserPushDevice(win: Window = window): PushDevice {
  const notification = () => (win as Window & { Notification?: typeof Notification }).Notification;
  return {
    availability: () => pushAvailability(win),
    permission() {
      return (notification()?.permission as PushPermission | undefined) ?? 'denied';
    },
    async requestPermission() {
      const api = notification();
      return api ? ((await api.requestPermission()) as PushPermission) : 'denied';
    },
    async current() {
      if (pushAvailability(win) !== 'available') return null;
      const sub = await (await registration(win)).pushManager.getSubscription();
      return sub ? toDeviceSubscription(sub) : null;
    },
    async subscribe(publicKey) {
      const key = decodeBase64Url(publicKey);
      const { pushManager } = await registration(win);
      const existing = await pushManager.getSubscription();
      if (existing && sameBytes(existing.options.applicationServerKey, key)) {
        return toDeviceSubscription(existing);
      }
      // Subscribed with other keys (rotated on the server): start again.
      await existing?.unsubscribe();
      const created = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
      return toDeviceSubscription(created);
    },
    async unsubscribe() {
      if (pushAvailability(win) !== 'available') return null;
      const sub = await (await registration(win)).pushManager.getSubscription();
      if (!sub) return null;
      await sub.unsubscribe();
      return sub.endpoint;
    },
  };
}
