import { normaliseBarcode, RETAIL_FORMATS, type RetailFormat } from './gtin';

/**
 * Reads retail barcodes from the live camera frame. The native
 * `BarcodeDetector` is used where the browser has one (Android Chrome, macOS
 * Chrome). Everywhere else, notably iOS Safari and Firefox, the zxing-wasm
 * reader is loaded on demand so it never weighs down the main bundle
 * (design §2, ADR-0004).
 */
export interface BarcodeReader {
  kind: 'native' | 'zxing';
  /** Normalised codes visible in the current frame, possibly none. */
  read(video: HTMLVideoElement): Promise<string[]>;
}

// Not yet in TypeScript's DOM lib.
interface DetectedBarcode {
  rawValue: string;
  format: string;
}
interface BarcodeDetectorInstance {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
interface BarcodeDetectorCtor {
  new (options?: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats(): Promise<string[]>;
}

function normaliseAll(found: { text: string; format: RetailFormat | undefined }[]): string[] {
  const codes = new Set<string>();
  for (const f of found) {
    const code = normaliseBarcode(f.text, f.format);
    if (code) codes.add(code);
  }
  return [...codes];
}

async function createNativeReader(): Promise<BarcodeReader | null> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Detector) return null;
  let supported: string[];
  try {
    supported = await Detector.getSupportedFormats();
  } catch {
    return null;
  }
  const formats = RETAIL_FORMATS.filter((f) => supported.includes(f));
  // Chrome on desktop Linux and Windows exposes the API with no formats.
  if (!formats.includes('ean_13')) return null;
  const detector = new Detector({ formats });
  return {
    kind: 'native',
    async read(video) {
      const found = await detector.detect(video);
      return normaliseAll(
        found.map((b) => ({
          text: b.rawValue,
          format: (RETAIL_FORMATS as readonly string[]).includes(b.format)
            ? (b.format as RetailFormat)
            : undefined,
        })),
      );
    },
  };
}

/** Picks the native detector when it can read EAN-13, otherwise loads zxing-wasm. */
export async function createBarcodeReader(): Promise<BarcodeReader> {
  const native = await createNativeReader();
  if (native) return native;
  const { createZxingReader } = await import('./zxingReader');
  return createZxingReader();
}
