import { useEffect, useRef, useState, type RefObject } from 'react';

export type CameraError = 'insecure' | 'unsupported' | 'denied' | 'no-camera' | 'in-use' | 'other';

export type CameraState =
  { status: 'starting' } | { status: 'live' } | { status: 'error'; error: CameraError };

/** Back camera at a resolution that reads small barcodes without straining older phones. */
export function openRearCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  });
}

function classify(err: unknown): CameraError {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-camera';
  if (name === 'NotReadableError' || name === 'AbortError') return 'in-use';
  return 'other';
}

/**
 * Streams the camera into `videoRef` while mounted. The camera is released
 * when the page is hidden (switching apps, locking the phone) and reopened on
 * return, so the scanner never keeps the camera light on in the background.
 */
export function useCamera(
  videoRef: RefObject<HTMLVideoElement | null>,
  open: () => Promise<MediaStream>,
): CameraState & { retry: () => void } {
  const [state, setState] = useState<CameraState>(() =>
    !window.isSecureContext
      ? { status: 'error', error: 'insecure' }
      : !navigator.mediaDevices?.getUserMedia
        ? { status: 'error', error: 'unsupported' }
        : { status: 'starting' },
  );
  const blocked =
    state.status === 'error' && (state.error === 'insecure' || state.error === 'unsupported');
  const openRef = useRef(open);
  /** Bumped by "Try again" after the user allows the camera (CameraDenied board). */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (blocked) return;
    let stream: MediaStream | null = null;
    let generation = 0;

    const stop = () => {
      generation++;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    const start = async () => {
      const mine = ++generation;
      setState({ status: 'starting' });
      try {
        const s = await openRef.current();
        if (mine !== generation) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const video = videoRef.current;
        if (video) {
          video.srcObject = s;
          // `autoPlay` usually starts it; play() covers browsers that wait.
          try {
            await video.play();
          } catch {
            // Interrupted by a stop, or autoplay already running: nothing to do.
          }
        }
        if (mine === generation) setState({ status: 'live' });
      } catch (err) {
        if (mine === generation) setState({ status: 'error', error: classify(err) });
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else if (!stream) void start();
    };

    void start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [blocked, videoRef, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
