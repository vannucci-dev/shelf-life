import { useCallback, useSyncExternalStore } from 'react';

/**
 * The app's top-level views. Paths are real URLs so a push notification
 * can deep-link to `/use-soon` (Req 5.3, design §4.4), which now lands on Home
 * (design §11.3). The service worker's navigate fallback serves the app shell for all.
 */
export type Route =
  | 'home'
  | 'inventory'
  | 'use-soon'
  | 'recipes'
  | 'settings'
  | 'settings-household'
  | 'settings-account'
  | 'settings-notifications'
  | 'sign-in'
  | 'scan'
  | 'photo'
  | 'add'
  | 'join';

export const ROUTE_PATHS: Readonly<Record<Route, string>> = {
  home: '/',
  inventory: '/inventory',
  'use-soon': '/use-soon',
  recipes: '/recipes',
  settings: '/settings',
  'settings-household': '/settings/household',
  'settings-account': '/settings/account',
  'settings-notifications': '/settings/notifications',
  'sign-in': '/sign-in',
  scan: '/scan',
  photo: '/photo',
  add: '/add',
  // Invite links are `/join/<code>` (task 22); `/join` alone asks for a code.
  join: '/join',
};

/** Unknown paths show Home rather than a dead end. */
export function routeFromPath(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/join' || path.startsWith('/join/')) return 'join';
  // Search lives on Inventory now (task 27); old links and bookmarks land there.
  if (path === '/search') return 'inventory';
  // Scans are checked one at a time on the scanner now; the old batch review lands there.
  if (path === '/scan/review') return 'scan';
  const match = (Object.keys(ROUTE_PATHS) as Route[]).find((r) => ROUTE_PATHS[r] === path);
  return match ?? 'home';
}

const NAVIGATE_EVENT = 'shelf-life:navigate';

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

const getPathname = () => window.location.pathname;

/** The code in an invite link (`/join/<code>`), as typed, or '' when there is none. */
export function joinCodeFromPath(pathname: string): string {
  const m = /^\/join\/([^/]+)\/?$/.exec(pathname);
  return m ? decodeURIComponent(m[1]!) : '';
}

/** Goes to a path on this site with a history entry, like following a link. */
export function goToPath(path: string) {
  if (window.location.pathname + window.location.search === path) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Goes to a path in place of the current history entry, so Back skips the page left behind. */
export function replacePath(path: string) {
  window.history.replaceState(null, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/**
 * The sign-in screen for coming back to `next` afterwards (Req 12.2): an
 * invite link, or the screen that sent the person to sign in.
 */
export function signInPath(next?: string): string {
  return next && next !== '/' ? `/sign-in?next=${encodeURIComponent(next)}` : '/sign-in';
}

/** Where to go after signing in: `?next=` when it is a path on this site, else Home. */
export function nextFromSearch(search: string): string {
  const next = new URLSearchParams(search).get('next') ?? '';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

/** The current path, updated on navigation. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPathname, () => '/');
}

/** The current route and a function to change it with a history entry, so Back works. */
export function useRoute(): [Route, (route: Route) => void] {
  const pathname = useSyncExternalStore(subscribe, getPathname, () => '/');
  const navigate = useCallback((route: Route) => goToPath(ROUTE_PATHS[route]), []);
  return [routeFromPath(pathname), navigate];
}
