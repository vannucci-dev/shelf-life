import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AddFood } from './add/AddFood.tsx';
import { ManualAddForm } from './add/ManualAddForm.tsx';
import { AuthContext } from './auth/authContext.ts';
import { getAuthService, type AuthService } from './auth/authService.ts';
import { SignInScreen } from './auth/SignInScreen.tsx';
import { ReviewScreen } from './barcode/ReviewScreen.tsx';
import { getBarcodeRemote, type BarcodeRemote } from './barcode/remote.ts';
import { useWaitingNames } from './barcode/useWaitingNames.ts';
import { getRepository, type Repository } from './db';
import { HomeScreen } from './home/HomeScreen.tsx';
import { HouseholdScreen } from './household/HouseholdScreen.tsx';
import { RemovedNotice } from './household/RemovedNotice.tsx';
import { HouseholdContext } from './household/householdContext.ts';
import { JoinScreen } from './household/JoinScreen.tsx';
import type { HouseholdRemote } from './household/remote.ts';
import { InventoryScreen, type LocationFilter } from './inventory/InventoryScreen.tsx';
import { LOCATION_LABELS } from './inventory/locations.ts';
import { RepositoryContext } from './inventory/repositoryContext.ts';
import { PushContext, type Push } from './push/pushContext.ts';
import { PushPrompt } from './push/PushPrompt.tsx';
import { usePushRefresh } from './push/usePushRefresh.ts';
import { UpdatePrompt } from './pwa/UpdatePrompt.tsx';
import { useOnlineStatus } from './pwa/useOnlineStatus.ts';
import {
  joinCodeFromPath,
  nextFromSearch,
  replacePath,
  ROUTE_PATHS,
  signInPath,
  goToPath,
  usePathname,
  useRoute,
  type Route,
} from './routing.ts';
import { BottomBar, ScreenHeader, WifiOffIcon, type BarTab } from './ui';
import { PhotoScreen } from './photo/PhotoScreen.tsx';
import {
  getExtractRemote,
  getPhotoStore,
  type ExtractRemote,
  type PhotoStore,
} from './photo/remote.ts';
import { focusOn } from './recipes/recipeSearch.ts';
import { RecipesScreen } from './recipes/RecipesScreen.tsx';
import { getRecipesRemote, type RecipesRemote } from './recipes/remote.ts';
import { primeScanFeedback } from './scanner/feedback.ts';
import { ScannerScreen } from './scanner/ScannerScreen.tsx';
import { AccountScreen } from './settings/AccountScreen.tsx';
import { NotificationsScreen } from './settings/NotificationsScreen.tsx';
import { SettingsScreen } from './settings/SettingsScreen.tsx';
import { getSyncRemote, type SyncRemote } from './sync/remote.ts';
import { SyncNowContext, SyncStatusContext } from './sync/syncStatus.ts';
import { useSync } from './sync/useSync.ts';

/** Which bottom-bar tab each route lights up. */
const BAR_TAB: Partial<Record<Route, BarTab>> = {
  home: 'home',
  'use-soon': 'home',
  inventory: 'inventory',
  recipes: 'recipes',
  settings: 'settings',
  'settings-household': 'settings',
  'settings-account': 'settings',
  'settings-notifications': 'settings',
};

/**
 * Full-screen flows and pages with a Close button hide the bar: adding food,
 * the settings pages, signing in and joining a household.
 */
const NO_BAR: ReadonlySet<Route> = new Set<Route>([
  'scan',
  'scan-review',
  'photo',
  'add',
  'settings-household',
  'settings-account',
  'settings-notifications',
  'sign-in',
  'join',
]);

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
  const [selected, setSelected] = useState<LocationFilter>('all');
  const extractRemote = extract === undefined ? getExtractRemote() : extract;
  const getRepo = useCallback(() => repository ?? getRepository(), [repository]);
  const { status: syncStatus, syncNow } = useSync(
    getRepo,
    auth === undefined ? getAuthService() : auth,
    sync === undefined ? getSyncRemote() : sync,
  );
  usePushRefresh(auth === undefined ? getAuthService() : auth, push);
  const barcodeRemote = barcode === undefined ? getBarcodeRemote() : barcode;
  useWaitingNames(getRepo, barcodeRemote, online);
  const [adding, setAdding] = useState(false);
  /** The tab an add flow (scan, photo, Add it yourself) goes back to when it closes or finishes. */
  const [returnTo, setReturnTo] = useState<Route>('home');
  const [notice, setNotice] = useState<string | null>(null);
  const repo = getRepo();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const offline = !online && (
    <span className="offline-badge" role="status">
      <WifiOffIcon />
      Offline
    </span>
  );

  /** Opens an add flow, remembering the tab to come back to. */
  const startAdd = (flow: 'scan' | 'photo' | 'add') => {
    if (BAR_TAB[route]) setReturnTo(route === 'use-soon' ? 'home' : route);
    // Audio may only start from a tap, so unlock the scan beep before opening the scanner.
    if (flow === 'scan') primeScanFeedback();
    setAdding(false);
    navigate(flow);
  };
  const startScan = () => startAdd('scan');
  const leaveAdd = () => navigate(returnTo);
  const finishAdd = (text: string) => {
    setNotice(text);
    leaveAdd();
  };
  /** Signed in and named: on to the invite or screen that asked, without Back returning here. */
  const afterSignIn = useCallback((next: string) => replacePath(next), []);
  const addedText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'} added`;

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
        return (
          <main aria-labelledby="join-heading">
            <JoinScreen
              code={joinCodeFromPath(pathname)}
              onClose={() => navigate('home')}
              onJoined={(text) => {
                setNotice(text);
                navigate('home');
              }}
            />
          </main>
        );
      case 'sign-in': {
        const next = nextFromSearch(window.location.search);
        return (
          <main aria-labelledby="sign-in-heading">
            <SignInScreen
              next={next}
              onClose={() => replacePath(next.startsWith('/join/') ? '/' : next)}
              onDone={afterSignIn}
            />
          </main>
        );
      }
      case 'settings-household':
        return (
          <main aria-labelledby="household-heading">
            <HouseholdScreen
              onClose={() => navigate('settings')}
              onJoin={() => navigate('join')}
              onSignIn={() => goToPath(signInPath(ROUTE_PATHS['settings-household']))}
              onNotice={setNotice}
            />
          </main>
        );
      case 'settings-account':
        return page(
          'account-heading',
          'Account',
          <AccountScreen
            onSignIn={() => goToPath(signInPath(ROUTE_PATHS.settings))}
            onLeft={(text) => {
              setNotice(text);
              replacePath(ROUTE_PATHS.settings);
            }}
          />,
          { onClose: () => navigate('settings') },
        );
      case 'settings-notifications':
        return page(
          'notifications-heading',
          'Notifications',
          <NotificationsScreen
            onSignIn={() => goToPath(signInPath(ROUTE_PATHS['settings-notifications']))}
          />,
          { onClose: () => navigate('settings') },
        );
      case 'photo':
        return (
          <main aria-labelledby="photo-heading">
            <PhotoScreen
              remote={extractRemote}
              store={photos === undefined ? getPhotoStore() : photos}
              onClose={leaveAdd}
              onDone={(n) => finishAdd(addedText(n))}
            />
          </main>
        );
      case 'scan':
        return (
          <main aria-labelledby="scan-heading">
            <ScannerScreen
              onClose={leaveAdd}
              onReview={() => navigate('scan-review')}
              onAddYourself={() => navigate('add')}
            />
          </main>
        );
      case 'scan-review':
        return (
          <main aria-labelledby="review-heading">
            <ReviewScreen
              remote={barcodeRemote}
              extract={extractRemote}
              onScanMore={() => navigate('scan')}
              onClose={leaveAdd}
              onDone={(n) => finishAdd(addedText(n))}
            />
          </main>
        );
      case 'add':
        return page(
          'add-heading',
          'Add it yourself',
          <ManualAddForm
            defaultLocation={selected === 'all' ? 'fridge' : selected}
            onSubmit={async (item) => {
              const created = await repo.items.create(item);
              finishAdd(
                `${created.name} added to the ${LOCATION_LABELS[created.location].toLowerCase()}`,
              );
            }}
          />,
          { onClose: leaveAdd },
        );
      case 'settings':
        return page(
          'settings-heading',
          'Settings',
          <SettingsScreen
            onHousehold={() => navigate('settings-household')}
            onAccount={() => navigate('settings-account')}
            onNotifications={() => navigate('settings-notifications')}
            onSignIn={() => goToPath(signInPath(ROUTE_PATHS.settings))}
            onJoin={() => navigate('join')}
          />,
        );
      case 'recipes':
        return page(
          'recipes-heading',
          'Recipes',
          <RecipesScreen
            remote={recipes === undefined ? getRecipesRemote() : recipes}
            online={online}
            onAddFood={() => setAdding(true)}
            onNotice={setNotice}
          />,
        );
      case 'inventory':
        return page(
          'inventory-heading',
          'Inventory',
          <>
            <PushPrompt />
            <InventoryScreen
              selected={selected}
              onSelect={setSelected}
              onScan={startScan}
              onAddManually={() => startAdd('add')}
            />
          </>,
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
              onAddManually={() => startAdd('add')}
              recipesHref={ROUTE_PATHS.recipes}
              onRecipes={(ids) => {
                focusOn(ids);
                navigate('recipes');
              }}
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
                      onAdd={() => setAdding(true)}
                    />
                  )}

                  <AddFood
                    open={adding}
                    onClose={() => setAdding(false)}
                    onScan={startScan}
                    onManual={() => startAdd('add')}
                    onPhoto={() => startAdd('photo')}
                  />

                  {notice && (
                    <div className={NO_BAR.has(route) ? 'toast no-bar' : 'toast'} role="status">
                      {notice}
                    </div>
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
