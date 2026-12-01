import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchTray } from './batchTray';
import type { BarcodeReader } from './reader';
import { ScannerScreen } from './ScannerScreen';

function fakeStream() {
  const track = { stop: vi.fn() };
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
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

describe('ScannerScreen', () => {
  it('adds each new code to the tray once while it stays in view, and buzzes', async () => {
    const { stream } = fakeStream();
    const { reader, state } = fakeReader();
    render(
      <ScannerScreen
        onDone={() => {}}
        openCamera={async () => stream}
        loadReader={async () => reader}
      />,
    );

    await screen.findByText(/Point the camera at a barcode/);
    state.frame = ['5000159484695'];
    const list = await screen.findByRole('list', { name: 'Scanned barcodes' });
    expect(list).toHaveTextContent('5000159484695');

    // Several more frames with the same code in view.
    await new Promise((r) => setTimeout(r, 350));
    expect(batchTray.get()).toEqual([expect.objectContaining({ code: '5000159484695', count: 1 })]);
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Added 5000159484695')).toHaveAttribute('role', 'status');

    state.frame = ['96385074'];
    await waitFor(() => expect(batchTray.get()).toHaveLength(2));
    expect(screen.getByRole('heading', { name: /Batch/ })).toHaveTextContent('2 items');
  });

  it('stops the camera when it closes', async () => {
    const { stream, track } = fakeStream();
    const { reader } = fakeReader();
    const { unmount } = render(
      <ScannerScreen
        onDone={() => {}}
        openCamera={async () => stream}
        loadReader={async () => reader}
      />,
    );
    await screen.findByText(/Point the camera/);
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });

  it('explains a blocked camera and does not load the reader', async () => {
    const loadReader = vi.fn();
    render(
      <ScannerScreen
        onDone={() => {}}
        openCamera={() => Promise.reject(new DOMException('no', 'NotAllowedError'))}
        loadReader={loadReader}
      />,
    );
    expect(await screen.findByText(/Camera access is blocked/)).toBeInTheDocument();
    expect(loadReader).not.toHaveBeenCalled();
  });

  it('accepts a typed barcode and rejects a bad one', async () => {
    render(
      <ScannerScreen
        onDone={() => {}}
        openCamera={() => Promise.reject(new DOMException('none', 'NotFoundError'))}
      />,
    );
    await screen.findByText(/No camera found/);
    const input = screen.getByLabelText('Type a barcode');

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
  });

  it('edits counts, removes entries, clears the batch and hands the tray to review', async () => {
    const onReview = vi.fn();
    act(() => {
      batchTray.add('5000159484695', 'camera');
      batchTray.add('96385074', 'camera');
    });
    render(
      <ScannerScreen
        onDone={() => {}}
        onReview={onReview}
        openCamera={() => Promise.reject(new DOMException('none', 'NotFoundError'))}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'One more 96385074' }));
    expect(screen.getByRole('group', { name: 'Count of 96385074' })).toHaveTextContent('2');
    fireEvent.click(screen.getByRole('button', { name: 'Remove 5000159484695' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 items' }));
    expect(onReview).toHaveBeenCalledWith([
      expect.objectContaining({ code: '96385074', count: 2 }),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Clear batch' }));
    expect(screen.getByText(/Scanned barcodes collect here/)).toBeInTheDocument();
  });

  it('remembers the sound setting', async () => {
    render(
      <ScannerScreen
        onDone={() => {}}
        openCamera={() => Promise.reject(new DOMException('none', 'NotFoundError'))}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Sound on' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Sound off' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(localStorage.getItem('shelf-life:scan-sound')).toBe('off');
  });
});
