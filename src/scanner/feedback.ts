/**
 * A short buzz and/or beep on each new scan, so the user can keep their eyes
 * on the shelf. Android vibrates; iOS Safari has no Vibration API, so the beep
 * is what most iPhone users get.
 *
 * Browsers only let audio start after a user gesture, so call
 * `primeScanFeedback()` from the tap that opens the scanner.
 */
let audio: AudioContext | null = null;

function getAudio(): AudioContext | null {
  if (audio) return audio;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audio = new Ctor();
  } catch {
    return null;
  }
  return audio;
}

export function primeScanFeedback() {
  const ctx = getAudio();
  if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
}

function beep(ctx: AudioContext) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = 1760;
  const t = ctx.currentTime;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.13);
}

export function signalScan({ sound }: { sound: boolean }) {
  if (typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(60);
    } catch {
      // Some browsers throw when vibration is blocked; the beep still plays.
    }
  }
  if (!sound) return;
  const ctx = getAudio();
  if (!ctx) return;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  try {
    beep(ctx);
  } catch {
    // Audio is a nicety; never let it break scanning.
  }
}

const SOUND_KEY = 'shelf-life:scan-sound';

export function loadSoundPreference(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveSoundPreference(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Not persisted; the toggle still applies for this visit.
  }
}
