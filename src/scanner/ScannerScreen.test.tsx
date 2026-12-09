import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchTray } from './batchTray';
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

beforeEach(() => {
  batchTray.clear();
  navigator.vibrate = vi.fn(() => true);
});

afterEach(() => vi.useRealTimers());

const noop = () => {};

/** The screen with its required callbacks; tests override what they check. */
function scanner(props: Partial<Parameters<typeof ScannerScreen>[0]> = {}) {
  return render(<ScannerScreen onClose={noop} onReview={noop} onAddYourself={noop} {...props} />);
}

describe('ScannerScreen', () => {
  it('adds each new code to the batch once while it stays in view, and buzzes', async () => {
    const { stream } = fakeStream();
    const { reader, state } = fakeReader();
    scanner({ openCamera: async () => stream, loadReader: async () => reader });

    await screen.findByText(/Point at a barcode/);
    state.frame = ['5000159484695'];
    expect(await screen.findByText('Scanned. 1 in this batch')).toHaveAttribute('role', 'status');

    // Several more frames with the same code in view.
    await new Promise((r) => setTimeout(r, 350));
    expect(batchTray.get()).toEqual([expect.objectContaining({ code: '5000159484695', count: 1 })]);
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Added 5000159484695')).toHaveAttribute('role', 'status');

    state.frame = ['96385074'];
    await waitFor(() => expect(batchTray.get()).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Done · check 2 items' })).toBeVisible();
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
    expect(batchTray.get()).toEqual([
      expect.objectContaining({ code: '0036000291452', source: 'typed' }),
    ]);
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Done · check 1 item' })).toBeVisible();
  });

  it('hands the batch to Check your items, and asks before discarding it on Close', async () => {
    const onReview = vi.fn();
    const onClose = vi.fn();
    act(() => {
      batchTray.add('5000159484695', 'camera');
      batchTray.add('96385074', 'camera');
      batchTray.add('96385074', 'camera');
    });
    scanner({
      onReview,
      onClose,
      openCamera: () => Promise.reject(new DOMException('none', 'NotFoundError')),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Done · check 3 items' }));
    expect(onReview).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Discard 3 scanned items?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep scanning' }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard and close',
      }),
    );
    expect(onClose).toHaveBeenCalled();
    expect(batchTray.get()).toEqual([]);
  });

  it('closes straight away with an empty batch', () => {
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
