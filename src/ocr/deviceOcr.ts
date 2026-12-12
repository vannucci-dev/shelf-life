/**
 * Reading text off a photo on the phone itself, with Tesseract (WebAssembly).
 * No network call and no API cost, so it runs before Claude is asked.
 *
 * Tesseract and its English model (about 7 MB together) load only the first
 * time a date photo is read, from our own origin (`/ocr/…`, copied there by the
 * `ocrAssets` plugin in vite.config.ts), never from a CDN. The service worker
 * keeps the scripts and Tesseract keeps the model in IndexedDB, so later reads
 * are quick and work offline.
 */

import type { Worker as OcrWorker } from 'tesseract.js';

/** How long the first read may take, model download included, before Claude takes over. */
const FIRST_READ_MS = 25_000;
const READ_MS = 10_000;

let worker: Promise<OcrWorker> | null = null;
let warm = false;

function assetsUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}ocr/${__OCR_VERSION__}/`, window.location.origin).href;
}

async function getWorker(): Promise<OcrWorker> {
  worker ??= (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const base = assetsUrl();
    const w = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: base,
      workerBlobURL: false,
    });
    // Labels are scattered words, not paragraphs.
    await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return w;
  })();
  try {
    return await worker;
  } catch (e) {
    worker = null;
    throw e;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ocr timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** The text in the image, or null when the reader can't run here (old browser, failed load, too slow). */
export async function readTextOnDevice(image: Blob): Promise<string | null> {
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return null;
  try {
    const text = await withTimeout(
      (async () => (await (await getWorker()).recognize(image)).data.text)(),
      warm ? READ_MS : FIRST_READ_MS,
    );
    warm = true;
    return text;
  } catch (e) {
    console.warn('on-device text reading failed', e);
    return null;
  }
}
