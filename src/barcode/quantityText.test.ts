import { describe, expect, it } from 'vitest';
import { parsePackSize } from './quantityText';

describe('parsePackSize', () => {
  it.each([
    ['415 g', { quantity: 415, unit: 'g' }],
    ['500g', { quantity: 500, unit: 'g' }],
    ['1 L', { quantity: 1, unit: 'L' }],
    ['1,5 l', { quantity: 1.5, unit: 'L' }],
    ['0.75 kg', { quantity: 0.75, unit: 'kg' }],
    ['6 x 330 ml', { quantity: 1980, unit: 'ml' }],
    ['4×0.1 l', { quantity: 0.4, unit: 'L' }],
    ['400 g (drained 240 g)', { quantity: 400, unit: 'g' }],
    ['70 cl.', { quantity: 700, unit: 'ml' }],
    ['500 GR', { quantity: 500, unit: 'g' }],
  ])('%s', (text, expected) => {
    expect(parsePackSize(text)).toEqual(expected);
  });

  it.each([undefined, '', 'family pack', '12 eggs', '0 g', 'g 500'])('leaves %j alone', (text) => {
    expect(parsePackSize(text)).toBeUndefined();
  });
});
