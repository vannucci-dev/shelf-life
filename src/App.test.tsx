import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { formatLongDate, toLocalIsoDate } from './domain';
import { testRepository } from './test/repository.ts';

describe('App shell', () => {
  it('opens on Home with the date caption and the bottom bar (design §11.2)', () => {
    window.history.replaceState(null, '', '/');
    render(<App repository={testRepository()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Shelf Life' })).toBeInTheDocument();
    expect(screen.getByText(formatLongDate(toLocalIsoDate()))).toBeInTheDocument();
    const bar = screen.getByRole('navigation', { name: 'Main' });
    expect(within(bar).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['Inventory', 'Recipes', 'Settings']) {
      expect(within(bar).getByRole('link', { name })).not.toHaveAttribute('aria-current');
    }
    expect(within(bar).getByRole('button', { name: 'Add food' })).toBeInTheDocument();
  });

  it('shows All and the four locations on Inventory', async () => {
    window.history.replaceState(null, '', '/inventory');
    const repo = testRepository();
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    render(<App repository={repo} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
    for (const name of ['All', 'Fridge', 'Freezer', 'Pantry', 'Spices']) {
      expect(await screen.findByRole('tab', { name })).toBeInTheDocument();
    }
  });

  it('moves between screens with the bottom bar', () => {
    render(<App repository={testRepository()} />);
    fireEvent.click(screen.getByRole('link', { name: 'Recipes' }));
    expect(window.location.pathname).toBe('/recipes');
    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(window.location.pathname).toBe('/');
  });

  it('opens Add food from +, with barcode first, and closes it with X (AddItem board)', () => {
    render(<App repository={testRepository()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add food' }));
    const sheet = screen.getByRole('dialog', { name: 'Add food' });
    const options = within(sheet)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(options).toEqual([
      'Close',
      expect.stringContaining('Scan barcode') as string,
      expect.stringContaining('Add it yourself') as string,
      expect.stringContaining('Use a photo') as string,
    ]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('goes to the scanner and the photo screen from Add food, without the bar', () => {
    render(<App repository={testRepository()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add food' }));
    fireEvent.click(screen.getByRole('button', { name: /Scan barcode/ }));
    expect(window.location.pathname).toBe('/scan');
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();

    window.history.replaceState(null, '', '/inventory');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add food' }));
    fireEvent.click(screen.getByRole('button', { name: /Use a photo/ }));
    expect(window.location.pathname).toBe('/photo');
  });

  it('switches location when a tab is clicked', async () => {
    window.history.replaceState(null, '', '/inventory');
    const repo = testRepository();
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    render(<App repository={repo} />);
    const all = await screen.findByRole('tab', { name: 'All' });
    expect(all).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: 'Pantry' }));

    expect(screen.getByRole('tab', { name: 'Pantry' })).toHaveAttribute('aria-selected', 'true');
    expect(all).toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByText('Nothing in the pantry yet.')).toBeInTheDocument();
  });

  it('moves between tabs with the arrow keys', async () => {
    window.history.replaceState(null, '', '/inventory');
    const repo = testRepository();
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    render(<App repository={repo} />);
    const all = await screen.findByRole('tab', { name: 'All' });
    all.focus();

    fireEvent.keyDown(all, { key: 'ArrowLeft' });
    const spices = screen.getByRole('tab', { name: 'Spices' });
    expect(spices).toHaveAttribute('aria-selected', 'true');
    expect(spices).toHaveFocus();

    fireEvent.keyDown(spices, { key: 'ArrowRight' });
    expect(all).toHaveAttribute('aria-selected', 'true');
  });

  it('shows an offline badge when the connection drops', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    render(<App repository={testRepository()} />);
    expect(screen.queryByText('Offline')).not.toBeInTheDocument();

    onLine.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText('Offline')).toHaveRole('status');
    onLine.mockRestore();
  });
});
