import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { AuthService, AuthUser } from '../auth/authService';
import type { Repository } from '../db';
import { readTextOnDevice } from '../ocr/deviceOcr';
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

/** Opens a field row's sheet, e.g. "Name" in "Item 2". */
function editField(section: HTMLElement, label: RegExp) {
  fireEvent.click(within(section).getByRole('button', { name: label }));
  return screen.findByRole('dialog');
}

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});
afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  repo = testRepository();
});

describe('Use a photo', () => {
  it('reads a shelf, marks hard-to-read fields, estimates missing dates and adds all (Req 2.1–2.7)', async () => {
    const extract = fakeExtract({ status: 'ok', items: [MILK, BEANS] });
    open(extract);
    pick();

    expect(await screen.findByRole('heading', { name: 'Check the photo' })).toBeVisible();
    expect(extract.extract).toHaveBeenCalledWith('items', expect.any(Blob));
    expect(screen.getByRole('img', { name: 'Your photo' })).toHaveAttribute('data-width', '1568');
    const milk = screen.getByRole('region', { name: 'Item 1' });
    const beans = screen.getByRole('region', { name: 'Item 2' });
    expect(within(milk).getByRole('button', { name: /^Name Semi-skimmed milk/ })).toBeVisible();
    // The date was hard to read: marked Check (Req 2.3).
    expect(within(milk).getByRole('button', { name: /^Use by 10 Dec 2026, Check/ })).toBeVisible();
    // The name was hard to read; no date, so an estimate (Req 2.4).
    expect(within(beans).getByRole('button', { name: /^Name Baked beans, Check/ })).toBeVisible();
    expect(within(beans).getByRole('button', { name: /^Good until ~.*, Estimated/ })).toBeVisible();
    expect(within(beans).getByRole('button', { name: 'Pantry' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Fix the name in its sheet; the Check mark goes.
    const sheet = await editField(beans, /^Name/);
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Baked beans' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(within(beans).getByRole('button', { name: /^Name Baked beans, change$/ })).toBeVisible();

    // The suggested location can be changed (Req 2.6).
    fireEvent.click(within(milk).getByRole('button', { name: 'Freezer' }));

    // Nothing is saved before confirming (Req 2.2).
    expect(await repo.items.listActive()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 items' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByText('2 items added')).toBeVisible();
    const items = await repo.items.listActive();
    expect(items.map((i) => [i.name, i.location, i.source, i.expiry_kind]).sort()).toEqual([
      ['Baked beans', 'pantry', 'photo', 'estimated'],
      ['Semi-skimmed milk', 'freezer', 'photo', 'use_by'],
    ]);
    expect(items.find((i) => i.name === 'Baked beans')?.extraction_confidence).toEqual({
      name: 0.5,
      expiry_date: 0,
    });
  });

  it('changes a date in its sheet', async () => {
    open(fakeExtract({ status: 'ok', items: [MILK] }));
    pick();
    const item = await screen.findByRole('region', { name: 'What we read' });
    const sheet = await editField(item, /^Use by/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Best before' }));
    fireEvent.change(within(sheet).getByLabelText('Best before date'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(
      within(item).getByRole('button', { name: /^Best before 20 Dec 2026, change$/ }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    const [saved] = await repo.items.listActive();
    expect(saved).toMatchObject({ expiry_date: '2026-12-20', expiry_kind: 'best_before' });
  });

  it('reads a close-up of the date on the phone in its sheet', async () => {
    const extract = fakeExtract({ status: 'ok', items: [MILK] });
    open(extract);
    pick();
    const item = await screen.findByRole('region', { name: 'What we read' });
    const sheet = await editField(item, /^Use by/);
    vi.mocked(readTextOnDevice).mockResolvedValueOnce('USE BY 14 DEC 2030');
    const input = within(sheet).getByRole('button', {
      name: 'Photo of the date',
    }).nextElementSibling!;
    fireEvent.change(input, { target: { files: [new File(['x'], 'date.jpg')] } });
    expect(
      await within(sheet).findByText(/Read “USE BY 14 DEC 2030” on this device/),
    ).toBeVisible();
    expect(within(sheet).getByLabelText('Use by date')).toHaveValue('2030-12-14');
    // Only the first photo of the shelf went to Claude.
    expect(extract.extract).toHaveBeenCalledTimes(1);
  });

  it('offers Add it yourself, with the photo kept, when reading fails (Req 2.5)', async () => {
    const upload = vi.fn(async (name: string) => `user-1/${name}`);
    const extract = fakeExtract({ status: 'timeout' });
    open(extract, { auth: signedIn(), photos: { upload, url: async () => null } });
    pick();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We couldn’t read this one');
    expect(alert).toHaveTextContent(/took too long/);
    expect(within(alert).getByRole('img', { name: 'Your photo' })).toBeVisible();

    // "Try again" sends the same photo once more.
    (extract.extract as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: 'timeout' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(extract.extract).toHaveBeenCalledTimes(2));

    fireEvent.click(await screen.findByRole('button', { name: 'Add it yourself' }));
    expect(screen.getByRole('heading', { name: 'Add it yourself' })).toBeVisible();
    expect(screen.getByText('We’ll keep this photo')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Leftover curry' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    const [item] = await repo.items.listActive();
    expect(item).toMatchObject({ name: 'Leftover curry', source: 'photo' });
    expect(item!.thumbnail_path).toMatch(/^user-1\/.+-thumb\.jpg$/);
  });

  it('falls back to Add it yourself when there is no backend', async () => {
    open(null);
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent(/isn’t set up here/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add it yourself' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    expect(await screen.findByText('Give it a name.')).toBeVisible();
  });

  it('explains a HEIC photo the browser cannot open', async () => {
    open(fakeExtract({ status: 'ok', items: [] }));
    pick('IMG_0002.heic');
    expect(await screen.findByRole('alert')).toHaveTextContent(/can’t open HEIC/);
  });

  it('says when no products were found', async () => {
    open(fakeExtract({ status: 'ok', items: [] }));
    pick();
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t find any food');
  });

  it('keeps no image unless asked, and a thumbnail when asked (Req 8.1, 8.2)', async () => {
    const upload = vi.fn(async (name: string) => `user-1/${name}`);
    const photos: PhotoStore = { upload, url: async () => null };
    open(fakeExtract({ status: 'ok', items: [MILK] }), { auth: signedIn(), photos });
    pick();

    const keep = await screen.findByRole('checkbox', { name: /Keep a small thumbnail/ });
    expect(keep).not.toBeChecked();
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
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
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  });
});
