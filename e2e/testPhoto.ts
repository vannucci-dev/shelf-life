import type { Page } from '@playwright/test';

/** A large test photo, drawn in the browser so the suite needs no image files. */
export async function bigPhoto(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = new OffscreenCanvas(w!, h!);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#c33';
      ctx.fillRect(0, 0, w!, h!);
      ctx.fillStyle = '#fff';
      ctx.font = '200px sans-serif';
      ctx.fillText('MILK', 100, 400);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    [width, height],
  );
  return Buffer.from(base64, 'base64');
}

/** A close-up of a printed label: dark text on a white pack, drawn in the browser. */
export async function labelPhoto(page: Page, lines: string[]): Promise<Buffer> {
  const base64 = await page.evaluate(async (text) => {
    const canvas = new OffscreenCanvas(1600, 900);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, 1600, 900);
    ctx.fillStyle = '#222';
    ctx.font = 'bold 96px sans-serif';
    text.forEach((line, i) => ctx.fillText(line, 80, 220 + i * 180));
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  }, lines);
  return Buffer.from(base64, 'base64');
}
