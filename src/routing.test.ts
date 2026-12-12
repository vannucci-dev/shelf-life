import { describe, expect, it } from 'vitest';
import { joinCodeFromPath, nextFromSearch, routeFromPath, signInPath } from './routing';

describe('routeFromPath', () => {
  it('maps /use-soon, with or without a trailing slash', () => {
    expect(routeFromPath('/use-soon')).toBe('use-soon');
    expect(routeFromPath('/use-soon/')).toBe('use-soon');
  });

  it('maps /settings', () => {
    expect(routeFromPath('/settings')).toBe('settings');
  });

  it('sends the old batch review to the scanner, where scans are checked now', () => {
    expect(routeFromPath('/scan/review')).toBe('scan');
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

describe('sign-in paths', () => {
  it('maps the settings pages and sign-in', () => {
    expect(routeFromPath('/settings/household')).toBe('settings-household');
    expect(routeFromPath('/settings/account')).toBe('settings-account');
    expect(routeFromPath('/settings/notifications')).toBe('settings-notifications');
    expect(routeFromPath('/sign-in')).toBe('sign-in');
  });

  it('carries where to go next, and only to paths on this site', () => {
    expect(signInPath('/join/K7MPQ2')).toBe('/sign-in?next=%2Fjoin%2FK7MPQ2');
    expect(signInPath('/')).toBe('/sign-in');
    expect(nextFromSearch('?next=%2Fjoin%2FK7MPQ2')).toBe('/join/K7MPQ2');
    expect(nextFromSearch('?next=https%3A%2F%2Fevil.example')).toBe('/');
    expect(nextFromSearch('?next=%2F%2Fevil.example')).toBe('/');
    expect(nextFromSearch('')).toBe('/');
  });
});
