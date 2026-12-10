import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { toLocalIsoDate } from '../domain';
import { testRepository } from '../test/repository.ts';

let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function openSettings() {
  window.history.replaceState(null, '', '/settings');
  return render(<App repository={repo} />);
}

describe('Settings', () => {
  it('opens from the nav', async () => {
    render(<App repository={repo} />);
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(window.location.pathname).toBe('/settings');
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the defaults: 3 days, no diets, photos not kept (Req 3.1, 8.2)', async () => {
    openSettings();
    expect(await screen.findByRole('button', { name: /Use soon window/ })).toHaveTextContent(
      '3 days',
    );
    expect(screen.getByRole('button', { name: /Diet/ })).toHaveTextContent('None set');
    expect(screen.getByRole('button', { name: /Notifications/ })).toHaveTextContent('Off');
    expect(screen.getByRole('switch', { name: 'Keep original photos' })).not.toBeChecked();
  });

  it('saves the use-soon window, and Use soon follows it (Req 3.1)', async () => {
    await repo.items.create({
      name: 'Cheese',
      location: 'fridge',
      expiry_date: toLocalIsoDate(new Date(Date.now() + 6 * 86_400_000)),
      expiry_kind: 'use_by',
    });
    openSettings();
    fireEvent.click(await screen.findByRole('button', { name: /Use soon window/ }));
    const sheet = screen.getByRole('dialog', { name: 'Use soon window' });
    expect(within(sheet).getByRole('radio', { name: '3 days' })).toBeChecked();
    fireEvent.click(within(sheet).getByRole('radio', { name: '7 days' }));
    await waitFor(async () => expect((await repo.settings.get()).expiring_soon_days).toBe(7));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Use soon window/ })).toHaveTextContent(
      '7 days',
    );

    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(await screen.findByText('Cheese')).toBeInTheDocument();
  });

  it('keeps a window set before that isn’t one of the choices', async () => {
    await repo.settings.update({ expiring_soon_days: 4 });
    openSettings();
    fireEvent.click(await screen.findByRole('button', { name: /Use soon window.*4 days/ }));
    expect(screen.getByRole('radio', { name: '4 days' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Today only' })).not.toBeChecked();
  });

  it('saves dietary preferences and the keep-photos toggle (Req 8.2)', async () => {
    openSettings();
    fireEvent.click(await screen.findByRole('button', { name: /Diet/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegan' }));
    await waitFor(async () => expect((await repo.settings.get()).dietary).toEqual(['vegan']));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gluten-free' }));
    await waitFor(async () =>
      expect((await repo.settings.get()).dietary).toEqual(['vegan', 'gluten_free']),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegan' }));
    await waitFor(async () => expect((await repo.settings.get()).dietary).toEqual(['gluten_free']));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Diet/ })).toHaveTextContent('Gluten-free');

    fireEvent.click(screen.getByRole('switch', { name: 'Keep original photos' }));
    await waitFor(async () => expect((await repo.settings.get()).keep_photos).toBe(true));
    expect(screen.getByRole('switch', { name: 'Keep original photos' })).toBeChecked();
  });

  it('opens Notifications, and has no household or account rows without a backend', async () => {
    openSettings();
    fireEvent.click(await screen.findByRole('button', { name: /Notifications/ }));
    expect(window.location.pathname).toBe('/settings/notifications');
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Household/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Account/ })).not.toBeInTheDocument();
  });

  describe('export (Req 7.4)', () => {
    let saved: { name: string; blob: Blob }[];

    beforeEach(() => {
      saved = [];
      let lastBlob: Blob | undefined;
      // jsdom has no object URLs and does not download; capture what would be saved.
      URL.createObjectURL = vi.fn((blob: Blob) => {
        lastBlob = blob;
        return 'blob:test';
      });
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        saved.push({ name: this.download, blob: lastBlob! });
      });
    });

    it('downloads a CSV of every item, used ones included', async () => {
      await repo.items.create({ name: 'Milk', location: 'fridge', quantity: 2 });
      const eggs = await repo.items.create({ name: 'Eggs, free range', location: 'fridge' });
      await repo.items.finish(eggs.id, 'consumed');
      openSettings();

      fireEvent.click(await screen.findByRole('button', { name: 'Export my data' }));
      fireEvent.click(screen.getByRole('button', { name: 'Download a spreadsheet (CSV)' }));
      const fileName = `shelf-life-${toLocalIsoDate()}.csv`;
      expect(await screen.findByText(`Exported 2 items to ${fileName}`)).toBeInTheDocument();

      expect(saved).toHaveLength(1);
      expect(saved[0]!.name).toBe(fileName);
      expect(saved[0]!.blob.type).toBe('text/csv;charset=utf-8');
      const lines = (await saved[0]!.blob.text()).replace('\uFEFF', '').split('\r\n');
      expect(lines[0]).toMatch(/^name,location,quantity,/);
      expect(lines[1]).toMatch(/^Milk,fridge,2,/);
      expect(lines[2]).toMatch(/^"Eggs, free range",fridge,.*,consumed,/);
    });

    it('downloads JSON with the settings and items', async () => {
      await repo.settings.update({ expiring_soon_days: 4 });
      await repo.items.create({ name: 'Rice', location: 'pantry' });
      openSettings();

      fireEvent.click(await screen.findByRole('button', { name: 'Export my data' }));
      fireEvent.click(screen.getByRole('button', { name: 'Download everything (JSON)' }));
      await screen.findByText(/^Exported 1 item to shelf-life-.*\.json$/);

      const data = JSON.parse(await saved[0]!.blob.text());
      expect(data).toMatchObject({
        app: 'shelf-life',
        format_version: 1,
        settings: { expiring_soon_days: 4 },
        items: [{ name: 'Rice', location: 'pantry', status: 'active' }],
      });
    });
  });
});
