import { useCallback, useSyncExternalStore } from 'react';

/**
 * The app's top-level views. Paths are real URLs so a push notification
 * can deep-link to `/use-soon` (Req 5.3, design §4.4). The service worker's
 * navigate fallback serves the app shell for both.
 */
export type Route =
  'inventory' | 'use-soon' | 'search' | 'recipes' | 'settings' | 'scan' | 'scan-review' | 'photo';

export const ROUTE_PATHS: Readonly<Record<Route, string>> = {
  inventory: '/',
  'use-soon': '/use-soon',
  search: '/search',
  recipes: '/recipes',
  settings: '/settings',
  scan: '/scan',
  'scan-review': '/scan/review',
  photo: '/photo',
};

/** Unknown paths show the inventory rather than a dead end. */
export function routeFromPath(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  const match = (Object.keys(ROUTE_PATHS) as Route[]).find((r) => ROUTE_PATHS[r] === path);
  return match ?? 'inventory';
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

/** The current route and a function to change it with a history entry, so Back works. */
export function useRoute(): [Route, (route: Route) => void] {
  const pathname = useSyncExternalStore(subscribe, getPathname, () => '/');
  const navigate = useCallback((route: Route) => {
    const path = ROUTE_PATHS[route];
    if (window.location.pathname === path) return;
    window.history.pushState(null, '', path);
    window.dispatchEvent(new Event(NAVIGATE_EVENT));
  }, []);
  return [routeFromPath(pathname), navigate];
}
