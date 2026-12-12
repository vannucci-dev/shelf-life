import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BarcodeRemote } from '../barcode/remote';
import { ScanItemSheet, type ScanSaved } from '../barcode/ScanItemSheet';
import type { ShelfLifeRule } from '../domain';
import type { ExtractRemote } from '../photo/remote';
import { CameraOffIcon, CheckIcon, ScreenHeader, SoundIcon, TorchIcon } from '../ui';
import { createDetectionFilter } from './detectionFilter';
import { loadSoundPreference, saveSoundPreference, signalScan } from './feedback';
import { normaliseBarcode } from './gtin';
import { createBarcodeReader, type BarcodeReader } from './reader';
import { openRearCamera, useCamera, type CameraError } from './useCamera';

/** Why the camera card shows instead of the viewfinder (CameraDenied board). */
const CAMERA_PROBLEMS: Record<CameraError | 'reader', { title: string; text: string }> = {
  denied: {
    title: 'Shelf Life can’t use the camera',
    text: 'Scanning needs camera access. On iPhone open Settings › Safari › Camera and choose Allow, then come back and try again.',
  },
  insecure: {
    title: 'The camera needs a secure page',
    text: 'The camera only works over HTTPS. You can enter the barcode number instead.',
  },
  unsupported: {
    title: 'This browser can’t use the camera',
    text: 'You can enter the barcode number instead, or add the item yourself.',
  },
  'no-camera': {
    title: 'No camera found',
    text: 'This device has no camera we can use. You can enter the barcode number instead.',
  },
  'in-use': {
    title: 'The camera is busy',
    text: 'Another app is using the camera. Close it, then try again.',
  },
  other: {
    title: 'The camera couldn’t start',
    text: 'Try again, or enter the barcode number instead.',
  },
  reader: {
    title: 'The barcode reader couldn’t load',
    text: 'Try again when you have a connection, or enter the barcode number instead.',
  },
};

/** Pause between frames: the native detector is cheap, zxing-wasm less so. */
const FRAME_GAP_MS: Record<BarcodeReader['kind'], number> = { native: 100, zxing: 180 };

interface TorchTrack extends MediaStreamTrack {
  getCapabilities(): MediaTrackCapabilities & { torch?: boolean };
}

interface Props {
  /** Leaves the scanner with nothing added. */
  onClose: () => void;
  /** Leaves after adding items, with how many went in. */
  onDone: (added: number) => void;
  /** Barcode lookups; `null` when this build has no backend. */
  remote: BarcodeRemote | null;
  /** Photo reading for labels and dates; `null` without a backend. */
  extract?: ExtractRemote | null;
  rules?: readonly ShelfLifeRule[];
  /** "No barcode? Add it yourself". */
  onAddYourself: () => void;
  /** Tests pass a fake camera and reader. */
  openCamera?: () => Promise<MediaStream>;
  loadReader?: () => Promise<BarcodeReader>;
}

function plural(n: number) {
  return `${n} ${n === 1 ? 'item' : 'items'}`;
}

/**
 * Barcode scanning, one item at a time (Scanner board, Req 9.2, 9.6, design
 * §4.2). Each new code buzzes or beeps and opens the item sheet over the
 * camera, where the user checks the name, quantity, place and date (an
 * estimate to start with) and adds it. Then the scanner carries on with the
 * next one, so a run of scans needs no tidying afterwards. Holding a code in
 * view doesn't open it twice.
 */
export function ScannerScreen({
  onClose,
  onDone,
  remote,
  extract = null,
  rules,
  onAddYourself,
  openCamera = openRearCamera,
  loadReader = createBarcodeReader,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const camera = useCamera(videoRef, openCamera);
  /** The code whose item sheet is open. */
  const [current, setCurrent] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);
  const [added, setAdded] = useState(0);
  const [lastAdded, setLastAdded] = useState<ScanSaved | null>(null);
  const [reader, setReader] = useState<BarcodeReader | null>(null);
  const [readerFailed, setReaderFailed] = useState(false);
  const [sound, setSound] = useState(loadSoundPreference);
  const soundRef = useRef(sound);
  const [lastScan, setLastScan] = useState<{ code: string; at: number } | null>(null);
  const [torch, setTorch] = useState<{ supported: boolean; on: boolean }>({
    supported: false,
    on: false,
  });
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  const filter = useRef(createDetectionFilter());

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  function open(code: string) {
    currentRef.current = code;
    setCurrent(code);
  }

  function closeSheet() {
    currentRef.current = null;
    setCurrent(null);
  }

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

  // The torch button shows only where the camera has one (most Android phones, not iOS).
  useEffect(() => {
    if (!live) return;
    const stream = videoRef.current?.srcObject as MediaStream | null | undefined;
    const track = stream?.getVideoTracks?.()[0] as TorchTrack | undefined;
    const supported = Boolean(track?.getCapabilities?.().torch);
    setTorch({ supported, on: false });
  }, [live]);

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
            // Codes seen while a sheet is open still count as in view, so the
            // one just added doesn't reopen while it's being put down.
            if (cancelled || !filter.current.accept(code, now) || currentRef.current) continue;
            signalScan({ sound: soundRef.current });
            setLastScan({ code, at: now });
            open(code);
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

  async function toggleTorch() {
    const stream = videoRef.current?.srcObject as MediaStream | null | undefined;
    const track = stream?.getVideoTracks?.()[0];
    if (!track) return;
    const on = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch({ supported: true, on });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }

  function toggleSound() {
    setSound((on) => {
      saveSoundPreference(!on);
      return !on;
    });
  }

  function addTyped(e: FormEvent) {
    e.preventDefault();
    const code = normaliseBarcode(typed);
    if (!code) {
      setTypedError('That doesn’t look like a barcode. Check the digits under the bars.');
      return;
    }
    open(code);
    setLastScan({ code, at: performance.now() });
    setTyped('');
    setTypedError(null);
  }

  /** Everything scanned is already added, so leaving needs no confirmation. */
  function close() {
    if (added > 0) onDone(added);
    else onClose();
  }

  function saved(item: ScanSaved) {
    setAdded((n) => n + 1);
    setLastAdded(item);
    closeSheet();
  }

  function retry() {
    setReaderFailed(false);
    camera.retry();
  }

  const problem = camera.status === 'error' ? camera.error : readerFailed ? 'reader' : null;
  const status =
    camera.status === 'starting'
      ? 'Starting the camera…'
      : live && !reader && !readerFailed
        ? 'Getting the scanner ready…'
        : lastAdded
          ? `${lastAdded.merged ? 'Added to your' : 'Added'} ${lastAdded.name}. ${plural(added)} so far`
          : null;

  return (
    <div className="scanner">
      <video
        ref={videoRef}
        className="scanner-video"
        playsInline
        muted
        autoPlay
        aria-label="Camera preview"
        data-reader={reader?.kind}
        hidden={problem !== null}
      />
      <div className="scanner-shade" aria-hidden="true" />

      <div className="scanner-content">
        <ScreenHeader id="scan-heading" title="Scan barcodes" onClose={close} />

        {problem === null ? (
          <>
            <p className="scanner-hint">
              Point at a barcode. You can check its details and date before scanning the next one.
            </p>
            <div className="viewfinder" aria-hidden="true">
              <span className="corner tl" />
              <span className="corner tr" />
              <span className="corner bl" />
              <span className="corner br" />
              <span className="viewfinder-line" />
              {/* Re-keyed on each scan so the flash replays. */}
              {lastScan && <span key={lastScan.at} className="viewfinder-flash" />}
            </div>
          </>
        ) : (
          <div className="scanner-problem">
            <span className="problem-icon" aria-hidden="true">
              <CameraOffIcon />
            </span>
            <h2>{CAMERA_PROBLEMS[problem].title}</h2>
            <p>{CAMERA_PROBLEMS[problem].text}</p>
            <div className="stack-actions">
              {problem !== 'insecure' && problem !== 'unsupported' && problem !== 'no-camera' && (
                <button type="button" className="button block" onClick={retry}>
                  Try again
                </button>
              )}
              <button type="button" className="button secondary block" onClick={onAddYourself}>
                Add it yourself
              </button>
            </div>
            <form className="typed-barcode" onSubmit={addTyped} noValidate>
              <label className="form-label" htmlFor="typed-barcode">
                Barcode number
              </label>
              <div className="typed-barcode-row">
                <input
                  id="typed-barcode"
                  className="text-input"
                  inputMode="numeric"
                  autoComplete="off"
                  enterKeyHint="done"
                  placeholder="The digits under the bars"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  aria-invalid={typedError ? true : undefined}
                  aria-describedby={typedError ? 'typed-error' : undefined}
                />
                <button type="submit" className="button secondary">
                  Add
                </button>
              </div>
              {typedError && (
                <p id="typed-error" className="form-error">
                  {typedError}
                </p>
              )}
            </form>
          </div>
        )}

        {status && (
          <p className="scanner-pill" role="status">
            {lastAdded && <CheckIcon size={16} />}
            {status}
          </p>
        )}
        <p className="visually-hidden" role="status" aria-live="polite">
          {lastScan ? `Scanned ${lastScan.code}` : ''}
        </p>
      </div>

      <div className="scanner-actions">
        <div className="scanner-actions-row">
          {torch.supported && problem === null && (
            <button
              type="button"
              className="scanner-round"
              aria-label="Torch"
              aria-pressed={torch.on}
              onClick={() => void toggleTorch()}
            >
              <TorchIcon />
            </button>
          )}
          {problem === null && (
            <button
              type="button"
              className="scanner-round"
              aria-label="Scan sound"
              aria-pressed={sound}
              onClick={toggleSound}
            >
              <SoundIcon off={!sound} />
            </button>
          )}
          {(problem === null || added > 0) && (
            <button type="button" className="scanner-done" onClick={close}>
              {added > 0 ? `Done · ${plural(added)} added` : 'Done'}
            </button>
          )}
        </div>
        {problem === null && (
          <button type="button" className="scanner-manual" onClick={onAddYourself}>
            No barcode? Add it yourself
          </button>
        )}
      </div>

      {current && (
        <ScanItemSheet
          key={lastScan?.at ?? current}
          code={current}
          remote={remote}
          extract={extract}
          rules={rules}
          onSaved={saved}
          onSkip={closeSheet}
        />
      )}
    </div>
  );
}
