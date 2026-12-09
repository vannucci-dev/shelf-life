import { useCallback, useState, type ReactNode } from 'react';
import { AddFood } from './add/AddFood.tsx';
import { AuthContext } from './auth/authContext.ts';
import { getAuthService, type AuthService } from './auth/authService.ts';
import { ReviewScreen } from './barcode/ReviewScreen.tsx';
import { getBarcodeRemote, type BarcodeRemote } from './barcode/remote.ts';
import { getRepository, type Repository } from './db';
import { HomeScreen } from './home/HomeScreen.tsx';
import { RemovedNotice } from './household/RemovedNotice.tsx';
import { HouseholdContext } from './household/householdContext.ts';
import { JoinScreen } from './household/JoinScreen.tsx';
import type { HouseholdRemote } from './household/remote.ts';
import type { Location } from './domain';
import { InventoryScreen } from './inventory/InventoryScreen.tsx';
import { LOCATION_LABELS } from './inventory/locations.ts';
import { RepositoryContext } from './inventory/repositoryContext.ts';
import { PushContext, type Push } from './push/pushContext.ts';
import { PushPrompt } from './push/PushPrompt.tsx';
import { usePushRefresh } from './push/usePushRefresh.ts';
import { UpdatePrompt } from './pwa/UpdatePrompt.tsx';
import { useOnlineStatus } from './pwa/useOnlineStatus.ts';
import { joinCodeFromPath, ROUTE_PATHS, usePathname, useRoute, type Route } from './routing.ts';
import {
  BottomBar,
  ScreenHeader,
  SearchIcon,
  SegmentedControl,
  WifiOffIcon,
  type BarTab,
  type Segment,
} from './ui';
import { PhotoScreen } from './photo/PhotoScreen.tsx';
import {
  getExtractRemote,
  getPhotoStore,
  type ExtractRemote,
  type PhotoStore,
} from './photo/remote.ts';
import { RecipesScreen } from './recipes/RecipesScreen.tsx';
import { getRecipesRemote, type RecipesRemote } from './recipes/remote.ts';
import { primeScanFeedback } from './scanner/feedback.ts';
import { ScannerScreen } from './scanner/ScannerScreen.tsx';
import { SearchScreen } from './search/SearchScreen.tsx';
import { SettingsScreen } from './settings/SettingsScreen.tsx';
import { getSyncRemote, type SyncRemote } from './sync/remote.ts';
import { SyncNowContext, SyncStatusContext } from './sync/syncStatus.ts';
import { useSync } from './sync/useSync.ts';

const LOCATION_SEGMENTS: readonly Segment[] = (Object.keys(LOCATION_LABELS) as Location[]).map(
  (id) => ({ id, label: LOCATION_LABELS[id] }),
);

/** Which bottom-bar tab each route lights up. */
const BAR_TAB: Partial<Record<Route, BarTab>> = {
  home: 'home',
  'use-soon': 'home',
  inventory: 'inventory',
  search: 'inventory',
  recipes: 'recipes',
  settings: 'settings',
};

/** Full-screen flows that hide the bar: scanning, reviewing and reading a photo. */
const NO_BAR: ReadonlySet<Route> = new Set<Route>(['scan', 'scan-review', 'photo']);

const BAR_HREFS: Readonly<Record<BarTab, string>> = {
  home: ROUTE_PATHS.home,
  inventory: ROUTE_PATHS.inventory,
  recipes: ROUTE_PATHS.recipes,
  settings: ROUTE_PATHS.settings,
};

interface Props {
  /** Defaults to the app-wide repository. Tests pass one on a throwaway database. */
  repository?: Repository;
  /** Defaults to the app-wide auth service. Tests pass a fake, or `null` for no backend. */
  auth?: AuthService | null;
  /** Defaults to the app-wide Supabase remote. Tests pass a fake server, or `null` for no sync. */
  sync?: SyncRemote | null;
  /** Defaults to the app-wide barcode lookup. Tests pass a fake, or `null` for no backend. */
  barcode?: BarcodeRemote | null;
  /** Defaults to the app-wide photo extraction. Tests pass a fake, or `null` for no backend. */
  extract?: ExtractRemote | null;
  /** Defaults to the app-wide photo store. Tests pass a fake, or `null` for no backend. */
  photos?: PhotoStore | null;
  /** Defaults to the app-wide recipe suggestions. Tests pass a fake, or `null` for no backend. */
  recipes?: RecipesRemote | null;
  /** Defaults to the browser and the app-wide push remote. Tests pass fakes. */
  push?: Push;
  /** Defaults to the app-wide household RPCs. Tests pass a fake, or `null` for no backend. */
  household?: HouseholdRemote | null;
}

export function App({
  repository,
  auth,
  sync,
  barcode,
  extract,
  photos,
  recipes,
  push,
  household,
}: Props) {
  const online = useOnlineStatus();
  const [route, navigate] = useRoute();
  const pathname = usePathname();
  const [selected, setSelected] = useState<Location>('fridge');
  const extractRemote = extract === undefined ? getExtractRemote() : extract;
  const getRepo = useCallback(() => repository ?? getRepository(), [repository]);
  const { status: syncStatus, syncNow } = useSync(
    getRepo,
    auth === undefined ? getAuthService() : auth,
    sync === undefined ? getSyncRemote() : sync,
  );
  usePushRefresh(auth === undefined ? getAuthService() : auth, push);
  /** The Add food sheet: closed, its menu, or straight on the item form. */
  const [adding, setAdding] = useState<false | 'menu' | 'manual'>(false);

  const offline = !online && (
    <span className="offline-badge" role="status">
      <WifiOffIcon />
      Offline
    </span>
  );

  // Audio may only start from a tap, so unlock the scan beep before opening the scanner.
  const startScan = () => {
    primeScanFeedback();
    setAdding(false);
    navigate('scan');
  };

  /** A screen: the shared header over its content, labelled by the heading. */
  const page = (
    id: string,
    title: string,
    content: ReactNode,
    header?: Partial<{ onClose: () => void; caption: boolean; actions: ReactNode }>,
  ) => (
    <main aria-labelledby={id}>
      <ScreenHeader
        id={id}
        title={title}
        caption={header?.caption}
        onClose={header?.onClose}
        actions={
          <>
            {offline}
            {header?.actions}
          </>
        }
      />
      {content}
    </main>
  );

  function screen(current: Route): ReactNode {
    switch (current) {
      case 'join':
        return page(
          'join-heading',
          'Join a household',
          <JoinScreen code={joinCodeFromPath(pathname)} onDone={() => navigate('inventory')} />,
        );
      case 'photo':
        return page(
          'photo-heading',
          'Add from a photo',
          <PhotoScreen
            remote={extractRemote}
            store={photos === undefined ? getPhotoStore() : photos}
            onCancel={() => navigate('inventory')}
            onDone={(location) => {
              if (location) setSelected(location);
              navigate('inventory');
            }}
          />,
        );
      case 'scan':
        return page(
          'scan-heading',
          'Scan barcodes',
          <ScannerScreen
            onDone={() => navigate('inventory')}
            onReview={() => navigate('scan-review')}
          />,
        );
      case 'scan-review':
        return page(
          'review-heading',
          'Review scanned items',
          <ReviewScreen
            remote={barcode === undefined ? getBarcodeRemote() : barcode}
            extract={extractRemote}
            onBack={() => navigate('scan')}
            onDone={(location) => {
              if (location) setSelected(location);
              navigate('inventory');
            }}
          />,
          { caption: false },
        );
      case 'settings':
        return page('settings-heading', 'Settings', <SettingsScreen />);
      case 'recipes':
        return page(
          'recipes-heading',
          'Recipes',
          <RecipesScreen remote={recipes === undefined ? getRecipesRemote() : recipes} />,
        );
      case 'search':
        return page('search-heading', 'Search', <SearchScreen />, {
          onClose: () => navigate('inventory'),
        });
      case 'inventory':
        return (
          <>
            <ScreenHeader
              title="Inventory"
              actions={
                <>
                  {offline}
                  {/* Until task 27 puts a search field on this screen. */}
                  <a
                    href={ROUTE_PATHS.search}
                    className="round-button"
                    aria-label="Search"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                        return;
                      e.preventDefault();
                      navigate('search');
                    }}
                  >
                    <SearchIcon />
                  </a>
                </>
              }
            />
            <PushPrompt />
            <SegmentedControl
              label="Locations"
              segments={LOCATION_SEGMENTS}
              selected={selected}
              onSelect={(id) => setSelected(id as Location)}
            />
            <main role="tabpanel" id={`panel-${selected}`} aria-labelledby={`tab-${selected}`}>
              <InventoryScreen key={selected} location={selected} />
            </main>
          </>
        );
      default:
        // Home, and /use-soon from notifications (Req 5.3).
        return page(
          'home-heading',
          'Shelf Life',
          <>
            <PushPrompt />
            <HomeScreen
              online={online}
              onScan={startScan}
              onAddManually={() => setAdding('manual')}
              recipesHref={ROUTE_PATHS.recipes}
              onRecipes={() => navigate('recipes')}
              joinHref={ROUTE_PATHS.join}
              onJoin={() => navigate('join')}
            />
          </>,
        );
    }
  }

  return (
    <RepositoryContext.Provider value={repository ?? null}>
      <AuthContext.Provider value={auth}>
        <SyncStatusContext.Provider value={syncStatus}>
          <SyncNowContext.Provider value={syncNow}>
            <HouseholdContext.Provider value={household}>
              <PushContext.Provider value={push}>
                <div className={NO_BAR.has(route) ? 'app' : 'app has-bar'}>
                  <RemovedNotice />

                  {screen(route)}

                  {!NO_BAR.has(route) && (
                    <BottomBar
                      active={BAR_TAB[route] ?? null}
                      hrefs={BAR_HREFS}
                      onNavigate={(tab) => navigate(tab)}
                      onAdd={() => setAdding('menu')}
                    />
                  )}

                  <AddFood
                    open={adding !== false}
                    startManual={adding === 'manual'}
                    defaultLocation={selected}
                    onClose={() => setAdding(false)}
                    onScan={startScan}
                    onPhoto={() => {
                      setAdding(false);
                      navigate('photo');
                    }}
                  />

                  <UpdatePrompt />
                </div>
              </PushContext.Provider>
            </HouseholdContext.Provider>
          </SyncNowContext.Provider>
        </SyncStatusContext.Provider>
      </AuthContext.Provider>
    </RepositoryContext.Provider>
  );
}
