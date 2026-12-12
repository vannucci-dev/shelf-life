import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repository } from '../db';
import { RepositoryContext } from '../inventory/repositoryContext';
import { testRepository } from '../test/repository';
import type { BarcodeReader } from './reader';
import { ScannerScreen } from './ScannerScreen';

function fakeStream() {
  const track = { stop: vi.fn() };
  return {
    stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream,
    track,
  };
}

/** A reader that reports whatever `frame` holds on each read. */
function fakeReader() {
  const state = { frame: [] as string[] };
  const reader: BarcodeReader = { kind: 'native', read: async () => state.frame };
  return { reader, state };
}

beforeAll(() => {
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
    get: () => 4,
    configurable: true,
  });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});

let repo: Repository;

beforeEach(() => {
  repo = testRepository();
  navigator.vibrate = vi.fn(() => true);
});

afterEach(() => vi.useRealTimers());

const noop = () => {};

/** The screen with its required callbacks; tests override what they check. */
function scanner(props: Partial<Parameters<typeof ScannerScreen>[0]> = {}) {
  return render(
    <RepositoryContext.Provider value={repo}>
      <ScannerScreen remote={null} onClose={noop} onDone={noop} onAddYourself={noop} {...props} />
    </RepositoryContext.Provider>,
  );
}

describe('ScannerScreen', () => {
  it('opens the item sheet once per code while it stays in view, and buzzes', async () => {
    const { stream } = fakeStream();
    const { reader, state } = fakeReader();
    scanner({ openCamera: async () => stream, loadReader: async () => reader });

    await screen.findByText(/Point at a barcode/);
    state.frame = ['96385074'];
    const sheet = await screen.findByRole('dialog', { name: 'Barcode 96385074' });
    expect(screen.getByText('Scanned 96385074')).toHaveAttribute('role', 'status');
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);

    // Not found here (no backend): name it in the sheet and add it.
    fireEvent.change(await within(sheet).findByLabelText('What is it?'), {
      target: { value: 'Farm shop eggs' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add and scan next' }));
    expect(await screen.findByText('Added Farm shop eggs. 1 item so far')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Still in view after adding: no second sheet, no second buzz.
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Done · 1 item added' })).toBeVisible();

    // A new code opens a new sheet; skipping it adds nothing.
    state.frame = ['5000159484695'];
    const next = await screen.findByRole('dialog', { name: /Barcode 5 000159 484695/ });
    fireEvent.click(await within(next).findByRole('button', { name: 'Skip this scan' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await repo.items.listActive()).toHaveLength(1);
  });

  it('stops the camera when it closes', async () => {
    const { stream, track } = fakeStream();
    const { reader } = fakeReader();
    const { unmount } = scanner({ openCamera: async () => stream, loadReader: async () => reader });
    await screen.findByText(/Point at a barcode/);
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });

  it('explains a blocked camera, offers Try again, and does not load the reader', async () => {
    const loadReader = vi.fn(() => new Promise<BarcodeReader>(() => {}));
    const onAddYourself = vi.fn();
    const { stream } = fakeStream();
    const openCamera = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
      .mockResolvedValue(stream);
    scanner({ openCamera, loadReader, onAddYourself });
    expect(
      await screen.findByRole('heading', { name: 'Shelf Life can’t use the camera' }),
    ).toBeVisible();
    expect(loadReader).not.toHaveBeenCalled();
    // No Done to tap with nothing scanned: Close leaves.
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add it yourself' }));
    expect(onAddYourself).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/Point at a barcode/);
    expect(openCamera).toHaveBeenCalledTimes(2);
  });

  it('accepts a typed barcode number and rejects a bad one', async () => {
    scanner({ openCamera: () => Promise.reject(new DOMException('none', 'NotFoundError')) });
    await screen.findByRole('heading', { name: 'No camera found' });
    const input = screen.getByLabelText('Barcode number');

    fireEvent.change(input, { target: { value: '5000159484694' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText(/doesn’t look like a barcode/)).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(input, { target: { value: '036000291452' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('dialog', { name: 'Barcode 0 036000 291452' })).toBeVisible();
    expect(input).toHaveValue('');
  });

  it('leaves with the count once something was added, without asking', async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    scanner({
      onDone,
      onClose,
      openCamera: () => Promise.reject(new DOMException('none', 'NotFoundError')),
    });
    const input = await screen.findByLabelText('Barcode number');
    fireEvent.change(input, { target: { value: '96385074' } });
    fireEvent.submit(input.closest('form')!);
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(await within(sheet).findByLabelText('What is it?'), {
      target: { value: 'Oat drink' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add and scan next' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(onDone).toHaveBeenCalledWith(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes straight away with nothing added', () => {
    const onClose = vi.fn();
    scanner({ onClose, openCamera: () => new Promise(() => {}) });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('remembers the sound setting', async () => {
    const { stream } = fakeStream();
    const { reader } = fakeReader();
    scanner({ openCamera: async () => stream, loadReader: async () => reader });
    const toggle = await screen.findByRole('button', { name: 'Scan sound' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('shelf-life:scan-sound')).toBe('off');
  });
});
