import type { MouseEvent, ReactNode } from 'react';
import { HomeIcon, InventoryIcon, PeopleIcon, PlusIcon, RecipesIcon } from './icons';

export type BarTab = 'home' | 'inventory' | 'recipes' | 'settings';

interface Props {
  /** The highlighted tab, or null on screens outside the four tabs. */
  active: BarTab | null;
  hrefs: Readonly<Record<BarTab, string>>;
  onNavigate: (tab: BarTab) => void;
  onAdd: () => void;
}

const TABS: readonly { id: BarTab; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Home', icon: <HomeIcon /> },
  { id: 'inventory', label: 'Inventory', icon: <InventoryIcon /> },
  { id: 'recipes', label: 'Recipes', icon: <RecipesIcon /> },
  { id: 'settings', label: 'Settings', icon: <PeopleIcon /> },
];

/** Let Cmd/Ctrl/Shift-click open links in a new tab as usual. */
function isModifiedClick(e: MouseEvent<HTMLAnchorElement>) {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
}

/**
 * The floating dark bar (design §11.2): Home, Inventory, the raised + button,
 * Recipes and Settings. The active tab is a green circle.
 */
export function BottomBar({ active, hrefs, onNavigate, onAdd }: Props) {
  const link = (tab: (typeof TABS)[number]) => (
    <a
      key={tab.id}
      href={hrefs[tab.id]}
      className="bar-link"
      aria-label={tab.label}
      aria-current={active === tab.id ? 'page' : undefined}
      onClick={(e) => {
        if (isModifiedClick(e)) return;
        e.preventDefault();
        onNavigate(tab.id);
      }}
    >
      {tab.icon}
    </a>
  );
  return (
    <nav className="bottom-bar" aria-label="Main">
      {TABS.slice(0, 2).map(link)}
      <button type="button" className="bar-add" aria-label="Add food" onClick={onAdd}>
        <PlusIcon />
      </button>
      {TABS.slice(2).map(link)}
    </nav>
  );
}
