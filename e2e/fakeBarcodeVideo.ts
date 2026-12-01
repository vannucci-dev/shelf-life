import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Writes a Y4M video of one EAN-13 barcode, for Chromium's fake camera
 * (`--use-file-for-fake-video-capture`). Generated at test time so the repo
 * doesn't carry a binary fixture.
 */
const L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const G = L.map((p) =>
  [...p]
    .map((b) => (b === '1' ? '0' : '1'))
    .reverse()
    .join(''),
);
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

/** The 95 modules of an EAN-13 symbol, '1' for a bar. */
function ean13Modules(code: string): string {
  const d = [...code].map(Number);
  const parity = PARITY[d[0]!]!;
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === 'L' ? L : G)[d[i]!]!;
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[d[i]!]!;
  return bits + '101';
}

export function writeBarcodeVideo(code: string): string {
  const width = 640;
  const height = 480;
  const module = 4;
  const bits = ean13Modules(code);
  const left = Math.floor((width - bits.length * module) / 2);
  const top = 140;
  const bottom = 340;

  const y = Buffer.alloc(width * height, 235); // white paper
  for (let row = top; row < bottom; row++) {
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] !== '1') continue;
      y.fill(16, row * width + left + i * module, row * width + left + (i + 1) * module);
    }
  }
  const chroma = Buffer.alloc((width / 2) * (height / 2) * 2, 128);
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, chroma]);

  const dir = join(tmpdir(), 'shelf-life-e2e');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `barcode-${code}.y4m`);
  writeFileSync(path, Buffer.concat([header, frame, frame]));
  return path;
}
