import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import {
  daysBetween,
  formatShortDate,
  toIsoDate,
  toLocalIsoDate,
  type IsoDate,
  type Item,
} from '../domain';
import { describeExpiry } from '../inventory/describeExpiry';
import { LOCATION_LABELS } from '../inventory/locations';
import { useInventory } from '../inventory/useInventory';
import { useItemSheets } from '../inventory/useItemSheets';
import { useSyncStatus } from '../sync/syncStatus';
import {
  BarcodeIcon,
  Card,
  CheckIcon,
  ChevronRightIcon,
  DaysTile,
  LimeLogo,
  PAST_TILE,
} from '../ui';
import { hasOnboarded, markOnboarded, ONBOARDING_TARGET, splitHome } from './homeItems';

interface Props {
  online: boolean;
  /** Opens the scanner (the main way to add food). */
  onScan: () => void;
  /** Opens the item form for typing an item in. */
  onAddManually: () => void;
  recipesHref: string;
  /** Opens Recipes with the hero card's items ticked and listed first. */
  onRecipes: (itemIds: string[]) => void;
  joinHref: string;
  onJoin: () => void;
}

/** Follows an in-app link without a page load, but lets modified clicks open a new tab. */
function inApp(go: () => void) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    go();
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function withinDays(days: number): string {
  return days === 0 ? 'Use today' : `Use within ${plural(days, 'day', 'days')}`;
}

function nothingWithin(days: number): string {
  return days === 0
    ? 'Nothing goes off today'
    : `Nothing goes off in the next ${plural(days, 'day', 'days')}`;
}

function inDays(date: IsoDate, today: IsoDate): string {
  const days = daysBetween(today, date);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

function lastSynced(at: Date, today: IsoDate): string {
  const day = toLocalIsoDate(at);
  if (day !== today) return formatShortDate(day, { reference: today });
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/**
 * Home (task 26, Req 3.2, 13.5, 13.6; boards Main, HomeEmpty, HomeOneItem,
 * HomeLoading, HomeOffline). A green card with what to use within the
 * "soon" window and a recipes button, a red Expired card where each item can
 * only be removed (recorded as thrown away, with Undo), and the
 * "N of 5 items added" card until the inventory first reaches 5 items.
 * Expired food is never offered for cooking (Req 10.10).
 */
export function HomeScreen({
  online,
  onScan,
  onAddManually,
  recipesHref,
  onRecipes,
  joinHref,
  onJoin,
}: Props) {
  const { items, soonDays, refresh } = useInventory();
  const { open, finish, ui } = useItemSheets(refresh);
  const sync = useSyncStatus();
  const today = toLocalIsoDate();
  const count = items?.length ?? 0;
  const [onboarded, setOnboarded] = useState(hasOnboarded);

  // Once the inventory reaches 5 the card goes for good, even if items are used up later.
  if (!onboarded && count >= ONBOARDING_TARGET) setOnboarded(true);
  useEffect(() => {
    if (onboarded && !hasOnboarded()) markOnboarded();
  }, [onboarded]);

  const offlineNote = !online && sync.state !== 'off' && (
    <p className="home-offline-note">
      Changes are saved on this phone and sync when you’re back online.
      {sync.lastSyncedAt && ` Last synced ${lastSynced(sync.lastSyncedAt, today)}.`}
    </p>
  );

  if (items === null) {
    return (
      <div className="home">
        <HomeSkeleton />
      </div>
    );
  }

  if (count === 0) {
    return (
      <div className="home">
        {offlineNote}
        <section className="home-welcome" aria-labelledby="home-welcome-title">
          <LimeLogo />
          <div className="home-welcome-text">
            <h2 id="home-welcome-title">Your kitchen is empty</h2>
            <p>
              Add what’s in your fridge and cupboards. We’ll tell you what to use first and find
              recipes for it.
            </p>
          </div>
          <button type="button" className="home-primary large" onClick={onScan}>
            <BarcodeIcon size={22} />
            Scan your first item
          </button>
          <button type="button" className="home-secondary" onClick={onAddManually}>
            Add it yourself
          </button>
        </section>
        <a href={joinHref} className="home-invite" onClick={inApp(onJoin)}>
          <span className="home-invite-text">
            <span className="home-invite-title">Got an invite?</span>
            <span className="home-invite-sub">Join someone’s household with their code</span>
          </span>
          <ChevronRightIcon />
        </a>
        {ui}
      </div>
    );
  }

  const { due, expired, nextUp } = splitHome(items, today, soonDays);
  const meta = (item: Item) => {
    const date = describeExpiry(item, today, soonDays).date;
    return [date, LOCATION_LABELS[item.location]].filter(Boolean).join(' · ');
  };

  return (
    <div className="home">
      {offlineNote}

      {due.length > 0 ? (
        <Card
          variant="hero"
          title={withinDays(soonDays)}
          titleId="home-due-title"
          aside={plural(due.length, 'item', 'items')}
        >
          <ul className="hero-rows" aria-labelledby="home-due-title">
            {due.map((item) => {
              const expiry = describeExpiry(item, today, soonDays);
              // Off-white tiles on the green card; amber "Past" for a best-before in its grace.
              const past = expiry.status === 'past_best_before';
              return (
                <li key={item.id}>
                  <button type="button" className="hero-row" onClick={() => open(item)}>
                    <DaysTile
                      date={expiry.iso}
                      today={today}
                      tone={past ? 'soon' : 'neutral'}
                      text={past ? PAST_TILE : undefined}
                    />
                    <span className="row-text">
                      <span className="hero-row-title">{item.name}</span>
                      <span className="hero-row-meta">{meta(item)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {online ? (
            <a
              href={recipesHref}
              className="hero-button"
              onClick={inApp(() => onRecipes(due.map((i) => i.id)))}
            >
              {due.length === 1 ? 'Find recipes for this' : `Find recipes for these ${due.length}`}
            </a>
          ) : (
            <button type="button" className="hero-button" disabled>
              Recipes need a connection
            </button>
          )}
        </Card>
      ) : (
        <section className="card card-hero hero-clear" aria-labelledby="home-clear-title">
          <div className="hero-clear-head">
            <span className="hero-clear-icon">
              <CheckIcon />
            </span>
            <span className="row-text">
              <h2 id="home-clear-title">Nothing to use up yet</h2>
              <span className="hero-clear-sub">{nothingWithin(soonDays)}</span>
            </span>
          </div>
          {nextUp && (
            <button type="button" className="hero-next" onClick={() => open(nextUp)}>
              <span className="row-text">
                <span className="hero-next-label">Next up</span>
                <span className="hero-row-title">{nextUp.name}</span>
              </span>
              <span className="hero-next-chip">
                {inDays(toIsoDate(nextUp.effective_expiry ?? nextUp.expiry_date!), today)}
              </span>
            </button>
          )}
        </section>
      )}

      {expired.length > 0 && (
        <Card variant="expired" title="Expired" titleId="home-expired-title">
          <ul className="expired-rows" aria-labelledby="home-expired-title">
            {expired.map((item) => (
              <li key={item.id} className="expired-row">
                <button type="button" className="expired-row-main" onClick={() => open(item)}>
                  <span className="hero-row-title">{item.name}</span>
                  <span className="row-meta">{meta(item)}</span>
                </button>
                <button
                  type="button"
                  className="remove-button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => void finish(item, 'discarded', true)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!onboarded && count < ONBOARDING_TARGET && <OnboardingCard count={count} onScan={onScan} />}

      {ui}
    </div>
  );
}

function OnboardingCard({ count, onScan }: { count: number; onScan: () => void }) {
  return (
    <section className="home-onboarding" aria-labelledby="home-onboarding-title">
      <div className="home-onboarding-text">
        <h2 id="home-onboarding-title">
          {count} of {ONBOARDING_TARGET} items added
        </h2>
        <p>Add a few more and your home will show what to use first, with recipes to match.</p>
      </div>
      <div
        className="home-progress"
        role="progressbar"
        aria-label="Items added"
        aria-valuemin={0}
        aria-valuemax={ONBOARDING_TARGET}
        aria-valuenow={count}
      >
        {Array.from({ length: ONBOARDING_TARGET }, (_, i) => (
          <span key={i} className={i < count ? 'filled' : undefined} />
        ))}
      </div>
      <button type="button" className="home-primary" onClick={onScan}>
        <BarcodeIcon size={22} />
        Scan more items
      </button>
    </section>
  );
}

/** HomeLoading: the hero's shape in shimmer while the inventory loads. */
function HomeSkeleton(): ReactNode {
  return (
    <>
      <section
        className="card card-hero home-skeleton"
        aria-busy="true"
        aria-label="Loading your food"
      >
        <span className="sk sk-title" aria-hidden="true" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="sk-row" aria-hidden="true">
            <span className="sk sk-tile" />
            <span className="sk-lines">
              <span className="sk sk-line" />
              <span className="sk sk-line short" />
            </span>
          </div>
        ))}
        <span className="sk sk-button" aria-hidden="true" />
      </section>
      <section className="card card-plain home-skeleton light" aria-hidden="true">
        <span className="sk sk-title short" />
        <span className="sk sk-block" />
      </section>
    </>
  );
}
