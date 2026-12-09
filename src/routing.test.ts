import { describe, expect, it } from 'vitest';
import { joinCodeFromPath, routeFromPath } from './routing';

describe('routeFromPath', () => {
  it('maps /use-soon, with or without a trailing slash', () => {
    expect(routeFromPath('/use-soon')).toBe('use-soon');
    expect(routeFromPath('/use-soon/')).toBe('use-soon');
  });

  it('maps /settings', () => {
    expect(routeFromPath('/settings')).toBe('settings');
  });

  it('sends old /search links to Inventory, where search lives now', () => {
    expect(routeFromPath('/search')).toBe('inventory');
  });

  it('maps /inventory', () => {
    expect(routeFromPath('/inventory')).toBe('inventory');
  });

  it('shows Home for the root and unknown paths', () => {
    expect(routeFromPath('/')).toBe('home');
    expect(routeFromPath('')).toBe('home');
    expect(routeFromPath('/nowhere')).toBe('home');
  });

  it('maps invite links to the join page', () => {
    expect(routeFromPath('/join/K7MPQ2')).toBe('join');
    expect(routeFromPath('/join')).toBe('join');
    expect(routeFromPath('/joinery')).toBe('home');
  });
});

describe('joinCodeFromPath', () => {
  it('reads the code from an invite link', () => {
    expect(joinCodeFromPath('/join/K7MPQ2')).toBe('K7MPQ2');
    expect(joinCodeFromPath('/join/k7mpq2/')).toBe('k7mpq2');
    expect(joinCodeFromPath('/join')).toBe('');
  });
});
