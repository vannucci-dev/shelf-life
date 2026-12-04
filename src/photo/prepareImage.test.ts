import { describe, expect, it } from 'vitest';
import { isHeic, scaledSize } from './prepareImage';

describe('scaledSize', () => {
  it('caps the long edge at 1568 px and keeps the shape', () => {
    // An iPhone 12 MP photo, portrait.
    expect(scaledSize(3024, 4032, 1568)).toEqual({ width: 1176, height: 1568 });
    expect(scaledSize(4032, 3024, 1568)).toEqual({ width: 1568, height: 1176 });
  });

  it('never enlarges a small photo', () => {
    expect(scaledSize(800, 600, 1568)).toEqual({ width: 800, height: 600 });
  });

  it('makes 200 px thumbnails', () => {
    expect(scaledSize(1176, 1568, 200)).toEqual({ width: 150, height: 200 });
  });
});

describe('isHeic', () => {
  it('spots HEIC by type or name', () => {
    expect(isHeic(new File([], 'IMG_0001.HEIC'))).toBe(true);
    expect(isHeic(new File([], 'photo', { type: 'image/heif' }))).toBe(true);
    expect(isHeic(new File([], 'photo.jpg', { type: 'image/jpeg' }))).toBe(false);
  });
});
