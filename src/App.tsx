import { useCallback, useState, type MouseEvent } from 'react';
import { AuthContext } from './auth/authContext.ts';
import { getAuthService, type AuthService } from './auth/authService.ts';
import { ReviewScreen } from './barcode/ReviewScreen.tsx';
import { getBarcodeRemote, type BarcodeRemote } from './barcode/remote.ts';
import { getRepository, type Repository } from './db';
import { RemovedNotice } from './household/RemovedNotice.tsx';
import { HouseholdContext } from './household/householdContext.ts';
import { JoinScreen } from './household/JoinScreen.tsx';
import type { HouseholdRemote } from './household/remote.ts';
import type { Location } from './domain';
import { InventoryScreen } from './inventory/InventoryScreen.tsx';
import { LOCATION_LABELS } from './inventory/locations.ts';
import { RepositoryContext } from './inventory/repositoryContext.ts';
import { LocationTabs, type LocationTab } from './LocationTabs.tsx';
import { PushContext, type Push } from './push/pushContext.ts';
import { PushPrompt } from './push/PushPrompt.tsx';
import { usePushRefresh } from './push/usePushRefresh.ts';
import { UpdatePrompt } from './pwa/UpdatePrompt.tsx';
import { useOnlineStatus } from './pwa/useOnlineStatus.ts';
import { joinCodeFromPath, ROUTE_PATHS, usePathname, useRoute, type Route } from './routing.ts';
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
import { UseSoonScreen } from './use-soon/UseSoonScreen.tsx';

const TABS: readonly LocationTab[] = (Object.keys(LOCATION_LABELS) as Location[]).map((id) => ({
  id,
  label: LOCATION_LABELS[id],
}));

const VIEWS: readonly { route: Route; label: string }[] = [
  { route: 'inventory', label: 'Inventory' },
  { route: 'use-soon', label: 'Use soon' },
  { route: 'search', label: 'Search' },
  { route: 'recipes', label: 'Recipes' },
  { route: 'settings', label: 'Settings' },
];

/** Let Cmd/Ctrl/Shift-click open links in a new tab as usual. */
function isModifiedClick(e: MouseEvent<HTMLAnchorElement>) {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
}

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

  return (
    <RepositoryContext.Provider value={repository ?? null}>
      <AuthContext.Provider value={auth}>
        <SyncStatusContext.Provider value={syncStatus}>
          <SyncNowContext.Provider value={syncNow}>
            <HouseholdContext.Provider value={household}>
              <PushContext.Provider value={push}>
                <div className="app">
                  <header className="app-header">
                    <h1>Shelf Life</h1>
                    <div className="app-header-actions">
                      {!online && (
                        <span className="offline-badge" role="status">
                          Offline
                        </span>
                      )}
                      <a
                        href={ROUTE_PATHS.photo}
                        className="scan-link"
                        aria-current={route === 'photo' ? 'page' : undefined}
                        onClick={(e) => {
                          if (isModifiedClick(e)) return;
                          e.preventDefault();
                          navigate('photo');
                        }}
                      >
                        Photo
                      </a>
                      <a
                        href={ROUTE_PATHS.scan}
                        className="scan-link"
                        aria-current={
                          route === 'scan' || route === 'scan-review' ? 'page' : undefined
                        }
                        onClick={(e) => {
                          if (isModifiedClick(e)) return;
                          e.preventDefault();
                          // Audio may only start from a tap, so unlock the scan beep here.
                          primeScanFeedback();
                          navigate('scan');
                        }}
                      >
                        Scan
                      </a>
                    </div>
                  </header>

                  <nav className="views" aria-label="Views">
                    {VIEWS.map((view) => (
                      <a
                        key={view.route}
                        href={ROUTE_PATHS[view.route]}
                        className="view-link"
                        aria-current={route === view.route ? 'page' : undefined}
                        onClick={(e) => {
                          if (isModifiedClick(e)) return;
                          e.preventDefault();
                          navigate(view.route);
                        }}
                      >
                        {view.label}
                      </a>
                    ))}
                  </nav>

                  <RemovedNotice />

                  {route === 'join' ? (
                    <main aria-labelledby="join-heading">
                      <h2 id="join-heading" className="view-heading">
                        Join a household
                      </h2>
                      <JoinScreen
                        code={joinCodeFromPath(pathname)}
                        onDone={() => navigate('inventory')}
                      />
                    </main>
                  ) : route === 'photo' ? (
                    <main aria-labelledby="photo-heading">
                      <h2 id="photo-heading" className="view-heading">
                        Add from a photo
                      </h2>
                      <PhotoScreen
                        remote={extractRemote}
                        store={photos === undefined ? getPhotoStore() : photos}
                        onCancel={() => navigate('inventory')}
                        onDone={(location) => {
                          if (location) setSelected(location);
                          navigate('inventory');
                        }}
                      />
                    </main>
                  ) : route === 'scan' ? (
                    <main aria-labelledby="scan-heading">
                      <h2 id="scan-heading" className="view-heading">
                        Scan barcodes
                      </h2>
                      <ScannerScreen
                        onDone={() => navigate('inventory')}
                        onReview={() => navigate('scan-review')}
                      />
                    </main>
                  ) : route === 'scan-review' ? (
                    <main aria-labelledby="review-heading">
                      <h2 id="review-heading" className="view-heading">
                        Review scanned items
                      </h2>
                      <ReviewScreen
                        remote={barcode === undefined ? getBarcodeRemote() : barcode}
                        extract={extractRemote}
                        onBack={() => navigate('scan')}
                        onDone={(location) => {
                          if (location) setSelected(location);
                          navigate('inventory');
                        }}
                      />
                    </main>
                  ) : route === 'settings' ? (
                    <main aria-labelledby="settings-heading">
                      <h2 id="settings-heading" className="view-heading">
                        Settings
                      </h2>
                      <SettingsScreen />
                    </main>
                  ) : route === 'recipes' ? (
                    <main aria-labelledby="recipes-heading">
                      <h2 id="recipes-heading" className="view-heading">
                        Recipes
                      </h2>
                      <RecipesScreen
                        remote={recipes === undefined ? getRecipesRemote() : recipes}
                      />
                    </main>
                  ) : route === 'search' ? (
                    <main aria-labelledby="search-heading">
                      <h2 id="search-heading" className="view-heading">
                        Search
                      </h2>
                      <SearchScreen />
                    </main>
                  ) : route === 'use-soon' ? (
                    <main aria-labelledby="use-soon-heading">
                      <h2 id="use-soon-heading" className="view-heading">
                        Use soon
                      </h2>
                      <UseSoonScreen />
                    </main>
                  ) : (
                    <>
                      <PushPrompt />
                      <LocationTabs
                        tabs={TABS}
                        selected={selected}
                        onSelect={(id) => setSelected(id as Location)}
                      />

                      <main
                        role="tabpanel"
                        id={`panel-${selected}`}
                        aria-labelledby={`tab-${selected}`}
                      >
                        <InventoryScreen key={selected} location={selected} />
                      </main>
                    </>
                  )}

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
