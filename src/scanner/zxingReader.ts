import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
// Served from our own origin and precached, so the fallback works offline.
// By default zxing-wasm would fetch it from a CDN.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { RetailFormat } from './gtin';
import type { BarcodeReader } from './reader';
import { normaliseBarcode } from './gtin';

const FORMAT_NAMES: Record<string, RetailFormat> = {
  EAN13: 'ean_13',
  EAN8: 'ean_8',
  UPCA: 'upc_a',
  UPCE: 'upc_e',
};

const OPTIONS: ReaderOptions = {
  formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
  tryHarder: true,
  maxNumberOfSymbols: 4,
};

/** Frames wider than this are scaled down first: plenty for a barcode, and much faster. */
const MAX_WIDTH = 960;

export async function createZxingReader(): Promise<BarcodeReader> {
  await prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith('.wasm') ? wasmUrl : prefix + path,
    },
    fireImmediately: true,
  });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available');

  return {
    kind: 'zxing',
    async read(video) {
      const { videoWidth: w, videoHeight: h } = video;
      if (!w || !h) return [];
      const scale = Math.min(1, MAX_WIDTH / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const results = await readBarcodes(image, OPTIONS);
      const codes = new Set<string>();
      for (const r of results) {
        if (!r.isValid) continue;
        const code = normaliseBarcode(r.text, FORMAT_NAMES[r.format]);
        if (code) codes.add(code);
      }
      return [...codes];
    },
  };
}
