import { describe, expect, it } from 'vitest';
import { routeFromPath } from './routing';

describe('routeFromPath', () => {
  it('maps /use-soon, with or without a trailing slash', () => {
    expect(routeFromPath('/use-soon')).toBe('use-soon');
    expect(routeFromPath('/use-soon/')).toBe('use-soon');
  });

  it('maps /settings', () => {
    expect(routeFromPath('/settings')).toBe('settings');
  });

  it('maps /search', () => {
    expect(routeFromPath('/search')).toBe('search');
  });

  it('shows the inventory for the root and unknown paths', () => {
    expect(routeFromPath('/')).toBe('inventory');
    expect(routeFromPath('')).toBe('inventory');
    expect(routeFromPath('/nowhere')).toBe('inventory');
  });
});
