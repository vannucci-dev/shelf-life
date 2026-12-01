import { useEffect, useRef, useState, type FormEvent } from 'react';
import { batchTray, useBatchTray, type TrayEntry } from './batchTray';
import { createDetectionFilter } from './detectionFilter';
import { loadSoundPreference, saveSoundPreference, signalScan } from './feedback';
import { normaliseBarcode } from './gtin';
import { createBarcodeReader, type BarcodeReader } from './reader';
import { openRearCamera, useCamera, type CameraError } from './useCamera';

const CAMERA_MESSAGES: Record<CameraError, string> = {
  insecure:
    'The camera only works over HTTPS (or on localhost). You can still type a barcode below.',
  unsupported: "This browser can't use the camera. You can still type a barcode below.",
  denied:
    'Camera access is blocked. Allow it for this site in your browser settings, then come back.',
  'no-camera': 'No camera found on this device. You can still type a barcode below.',
  'in-use': 'The camera is busy in another app. Close it and try again.',
  other: "The camera couldn't start. You can still type a barcode below.",
};

/** Pause between frames: the native detector is cheap, zxing-wasm less so. */
const FRAME_GAP_MS: Record<BarcodeReader['kind'], number> = { native: 100, zxing: 180 };

interface Props {
  /** Returns to wherever the user came from. */
  onDone: () => void;
  /**
   * Turns the tray into drafts. Barcode lookup (task 11) plugs in here; until
   * then the tray just collects codes.
   */
  onReview?: (entries: readonly TrayEntry[]) => void;
  /** Tests pass a fake camera and reader. */
  openCamera?: () => Promise<MediaStream>;
  loadReader?: () => Promise<BarcodeReader>;
}

/**
 * Continuous barcode scanning into a batch tray (Req 9.6, design §4.2).
 * Every new code buzzes or beeps and lands in the tray; holding a code in view
 * doesn't add it twice.
 */
export function ScannerScreen({
  onDone,
  onReview,
  openCamera = openRearCamera,
  loadReader = createBarcodeReader,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const camera = useCamera(videoRef, openCamera);
  const tray = useBatchTray();
  const [reader, setReader] = useState<BarcodeReader | null>(null);
  const [readerFailed, setReaderFailed] = useState(false);
  const [sound, setSound] = useState(loadSoundPreference);
  const soundRef = useRef(sound);
  const [lastScan, setLastScan] = useState<{ code: string; at: number } | null>(null);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  const filter = useRef(createDetectionFilter());

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  const live = camera.status === 'live';

  // Load the reader once the camera is up, so a denied camera never downloads the wasm.
  useEffect(() => {
    if (!live || reader || readerFailed) return;
    let cancelled = false;
    loadReader().then(
      (r) => !cancelled && setReader(r),
      () => !cancelled && setReaderFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [live, reader, readerFailed, loadReader]);

  useEffect(() => {
    if (!live || !reader) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      const video = videoRef.current;
      if (video && video.readyState >= 2) {
        try {
          const codes = await reader.read(video);
          const now = performance.now();
          for (const code of codes) {
            if (cancelled || !filter.current.accept(code, now)) continue;
            batchTray.add(code, 'camera');
            signalScan({ sound: soundRef.current });
            setLastScan({ code, at: now });
          }
        } catch {
          // A bad frame (e.g. mid-resize) is skipped; the next one usually reads.
        }
      }
      if (!cancelled) timer = setTimeout(() => void tick(), FRAME_GAP_MS[reader.kind]);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [live, reader]);

  function addTyped(e: FormEvent) {
    e.preventDefault();
    const code = normaliseBarcode(typed);
    if (!code) {
      setTypedError('That doesn’t look like a barcode. Check the digits under the bars.');
      return;
    }
    batchTray.add(code, 'typed');
    setLastScan({ code, at: performance.now() });
    setTyped('');
    setTypedError(null);
  }

  function toggleSound() {
    setSound((on) => {
      saveSoundPreference(!on);
      return !on;
    });
  }

  function clearTray() {
    batchTray.clear();
    filter.current.reset();
  }

  const total = tray.reduce((n, e) => n + e.count, 0);
  const status =
    camera.status === 'error'
      ? CAMERA_MESSAGES[camera.error]
      : camera.status === 'starting'
        ? 'Starting the camera…'
        : readerFailed
          ? "The barcode reader couldn't load. You can still type a barcode below."
          : !reader
            ? 'Loading the barcode reader…'
            : 'Point the camera at a barcode. Each new one is added to the batch.';

  return (
    <div className="scanner">
      <div className="scanner-toolbar">
        <button
          type="button"
          className="button secondary"
          aria-pressed={sound}
          onClick={toggleSound}
        >
          Sound {sound ? 'on' : 'off'}
        </button>
        <button type="button" className="button" onClick={onDone}>
          Done
        </button>
      </div>

      <div className="viewfinder" data-reader={reader?.kind} hidden={camera.status === 'error'}>
        <video ref={videoRef} playsInline muted autoPlay aria-label="Camera preview" />
        <div className="viewfinder-guide" aria-hidden="true" />
        {/* Re-keyed on each scan so the flash animation replays. */}
        {lastScan && <div key={lastScan.at} className="viewfinder-flash" aria-hidden="true" />}
      </div>

      <p
        className={camera.status === 'error' ? 'scanner-status form-error' : 'scanner-status muted'}
      >
        {status}
      </p>

      <p className="visually-hidden" role="status" aria-live="polite">
        {lastScan ? `Added ${lastScan.code}` : ''}
      </p>

      <form className="scanner-typed" onSubmit={addTyped} noValidate>
        <label className="field">
          Type a barcode
          <input
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-invalid={typedError ? true : undefined}
            aria-describedby={typedError ? 'typed-error' : undefined}
          />
        </label>
        <button type="submit" className="button">
          Add
        </button>
      </form>
      {typedError && (
        <p id="typed-error" className="form-error">
          {typedError}
        </p>
      )}

      <section className="tray" aria-labelledby="tray-heading">
        <h3 id="tray-heading">
          Batch{' '}
          <span className="muted">
            · {total} {total === 1 ? 'item' : 'items'}
          </span>
        </h3>
        {tray.length === 0 ? (
          <p className="muted">Scanned barcodes collect here, ready to add together.</p>
        ) : (
          <>
            <ul className="tray-list" aria-label="Scanned barcodes">
              {tray.map((entry) => (
                <li
                  key={entry.code}
                  className={`tray-entry${lastScan?.code === entry.code ? ' recent' : ''}`}
                >
                  <span className="tray-code">{entry.code}</span>
                  <div className="stepper" role="group" aria-label={`Count of ${entry.code}`}>
                    <button
                      type="button"
                      aria-label={`One less ${entry.code}`}
                      onClick={() => batchTray.setCount(entry.code, entry.count - 1)}
                    >
                      −
                    </button>
                    <output>{entry.count}</output>
                    <button
                      type="button"
                      aria-label={`One more ${entry.code}`}
                      onClick={() => batchTray.setCount(entry.code, entry.count + 1)}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className="chip"
                    aria-label={`Remove ${entry.code}`}
                    onClick={() => batchTray.remove(entry.code)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
            <div className="chip-row">
              {onReview && (
                <button type="button" className="button" onClick={() => onReview(tray)}>
                  Review {total} {total === 1 ? 'item' : 'items'}
                </button>
              )}
              <button type="button" className="button secondary" onClick={clearTray}>
                Clear batch
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
