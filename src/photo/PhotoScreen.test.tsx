import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { AuthService, AuthUser } from '../auth/authService';
import type { Repository } from '../db';
import { batchTray } from '../scanner/batchTray';
import { testRepository } from '../test/repository.ts';
import type { ExtractRemote, ExtractResult, ExtractedItem, PhotoStore } from './remote';

// jsdom can't decode images or draw on a canvas; the resizing is covered in e2e.
vi.mock('./prepareImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./prepareImage')>();
  const prepared = (width: number, height: number) => ({
    blob: new Blob(['jpeg'], { type: 'image/jpeg' }),
    width,
    height,
  });
  return {
    ...actual,
    prepareImage: vi.fn(async (file: File) => {
      if (file.name.endsWith('.heic')) throw new actual.PrepareImageError('heic_unsupported');
      return prepared(1568, 1176);
    }),
    makeThumbnail: vi.fn(async () => prepared(200, 150)),
  };
});

const MILK: ExtractedItem = {
  name: 'Semi-skimmed milk',
  brand: null,
  category: 'milk',
  quantity: 1,
  unit: 'L',
  expiry_date: '2026-12-10',
  expiry_kind: 'use_by',
  expiry_text: 'USE BY 10 DEC',
  suggested_location: 'fridge',
  confidence: { name: 0.95, expiry_date: 0.4 },
};
const BEANS: ExtractedItem = {
  ...MILK,
  name: 'Baked beans',
  category: 'tinned_food',
  quantity: 2,
  unit: null,
  expiry_date: null,
  expiry_kind: 'none',
  expiry_text: null,
  suggested_location: 'pantry',
  confidence: { name: 0.5, expiry_date: 0 },
};

let repo: Repository;

function fakeExtract(answer: ExtractResult<'items'>): ExtractRemote {
  return { extract: vi.fn(async () => answer) } as unknown as ExtractRemote;
}

function signedIn(): AuthService {
  const user: AuthUser = { id: 'user-1', email: 'me@example.com' };
  return {
    currentUser: async () => user,
    onChange: () => () => {},
  } as unknown as AuthService;
}

function open(
  extract: ExtractRemote | null,
  options: { auth?: AuthService; photos?: PhotoStore } = {},
) {
  window.history.replaceState(null, '', '/photo');
  render(
    <App
      repository={repo}
      auth={options.auth ?? null}
      sync={null}
      barcode={null}
      extract={extract}
      photos={options.photos ?? null}
    />,
  );
}

function pick(name = 'IMG_0001.jpg') {
  const input = screen.getByTestId('camera-input');
  fireEvent.change(input, { target: { files: [new File(['x'], name, { type: 'image/jpeg' })] } });
}

const draft = (n: number) => screen.findByRole('listitem', { name: `Draft ${n}` });

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});
afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  repo = testRepository();
  batchTray.clear();
});

describe('Add from a photo', () => {
  it('reads a shelf, flags unsure fields, estimates missing dates and adds all (Req 2.1–2.7)', async () => {
    const extract = fakeExtract({ status: 'ok', items: [MILK, BEANS] });
    open(extract);
    pick();

    const milk = await draft(1);
    expect(extract.extract).toHaveBeenCalledWith('items', expect.any(Blob));
    expect(screen.getByRole('img', { name: 'Your photo' })).toHaveAttribute('data-width', '1568');
    expect(within(milk).getByLabelText('Name')).toHaveValue('Semi-skimmed milk');
    expect(within(milk).getByLabelText('Expiry date')).toHaveValue('2026-12-10');
    expect(within(milk).getByLabelText('Expiry date').closest('.field')).toHaveClass('flagged');
    expect(within(milk).getByText(/Not sure about this one.*USE BY 10 DEC/)).toBeVisible();

    const beans = await draft(2);
    expect(within(beans).getByLabelText('Name').closest('.field')).toHaveClass('flagged');
    expect(within(beans).getByLabelText('Location')).toHaveValue('pantry');
    expect(within(beans).getByLabelText('Date type')).toHaveValue('estimated');
    expect(within(beans).getByText(/No date found, so this is an estimate/)).toBeVisible();

    // The suggested location can be changed (Req 2.6).
    fireEvent.change(within(milk).getByLabelText('Location'), { target: { value: 'freezer' } });

    // Nothing is saved before confirming (Req 2.2).
    expect(await repo.items.listActive()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));

    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    const items = await repo.items.listActive();
    expect(items.map((i) => [i.name, i.location, i.source, i.expiry_kind]).sort()).toEqual([
      ['Baked beans', 'pantry', 'photo', 'estimated'],
      ['Semi-skimmed milk', 'freezer', 'photo', 'use_by'],
    ]);
    expect(items.find((i) => i.name === 'Baked beans')?.extraction_confidence).toEqual({
      name: 0.5,
      expiry_date: 0,
    });
    expect(await screen.findByRole('tab', { name: 'Freezer' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('falls back to a blank form with the photo still shown when reading fails (Req 2.5)', async () => {
    const extract = fakeExtract({ status: 'timeout' });
    open(extract);
    pick();

    expect(await screen.findByRole('alert')).toHaveTextContent(/took too long/);
    expect(screen.getByRole('img', { name: 'Your photo' })).toBeVisible();
    const blank = await draft(1);
    expect(within(blank).getByLabelText('Name')).toHaveValue('');

    // "Try again" sends the same photo once more.
    (extract.extract as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      status: 'ok',
      items: [MILK],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByDisplayValue('Semi-skimmed milk')).toBeVisible();
    expect(extract.extract).toHaveBeenCalledTimes(2);
  });

  it('lets the user type items in when there is no backend, and asks for a name', async () => {
    open(null);
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent(/isn’t set up here/);
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    expect(await screen.findByText('Give it a name.')).toBeVisible();

    fireEvent.change(within(await draft(1)).getByLabelText('Name'), {
      target: { value: 'Leftover curry' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add another item' }));
    fireEvent.change(within(await draft(2)).getByLabelText('Name'), {
      target: { value: 'Rice' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));
    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    expect((await repo.items.listActive()).map((i) => i.name).sort()).toEqual([
      'Leftover curry',
      'Rice',
    ]);
  });

  it('explains a HEIC photo the browser cannot open', async () => {
    open(fakeExtract({ status: 'ok', items: [] }));
    pick('IMG_0002.heic');
    expect(await screen.findByRole('alert')).toHaveTextContent(/can’t open HEIC/);
  });

  it('says when no products were found', async () => {
    open(fakeExtract({ status: 'ok', items: [] }));
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent(/No food products found/);
  });

  it('keeps no image unless asked, and a thumbnail when asked (Req 8.1, 8.2)', async () => {
    const upload = vi.fn(async (name: string) => `user-1/${name}`);
    const photos: PhotoStore = { upload, url: async () => null };
    open(fakeExtract({ status: 'ok', items: [MILK] }), { auth: signedIn(), photos });
    pick();

    const keep = await screen.findByRole('checkbox', { name: /Keep a small thumbnail/ });
    expect(keep).not.toBeChecked();
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));

    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
    // Only the thumbnail: "Keep original photos" is off.
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]![0]).toMatch(/-thumb\.jpg$/);
    const [item] = await repo.items.listActive();
    expect(item!.thumbnail_path).toMatch(/^user-1\/.+-thumb\.jpg$/);
  });

  it('keeps the photo too when "Keep original photos" is on', async () => {
    await repo.settings.update({ keep_photos: true });
    const upload = vi.fn(async (name: string) => `user-1/${name}`);
    open(fakeExtract({ status: 'ok', items: [MILK] }), {
      auth: signedIn(),
      photos: { upload, url: async () => null },
    });
    pick();
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /Keep a small thumbnail/ })).toBeChecked(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 item' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  });
});
