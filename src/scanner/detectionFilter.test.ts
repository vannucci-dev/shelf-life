import { describe, expect, it } from 'vitest';
import { createDetectionFilter } from './detectionFilter';

describe('createDetectionFilter', () => {
  it('counts a code once while it stays in view', () => {
    const filter = createDetectionFilter(1000);
    expect(filter.accept('A', 0)).toBe(true);
    expect(filter.accept('A', 200)).toBe(false);
    expect(filter.accept('A', 900)).toBe(false);
    expect(filter.accept('A', 1800)).toBe(false);
  });

  it('counts it again after it has been out of view for the gap', () => {
    const filter = createDetectionFilter(1000);
    filter.accept('A', 0);
    expect(filter.accept('A', 1001)).toBe(true);
  });

  it('tracks codes independently', () => {
    const filter = createDetectionFilter(1000);
    expect(filter.accept('A', 0)).toBe(true);
    expect(filter.accept('B', 100)).toBe(true);
    expect(filter.accept('A', 200)).toBe(false);
  });

  it('forgets codes on reset', () => {
    const filter = createDetectionFilter(1000);
    filter.accept('A', 0);
    filter.reset();
    expect(filter.accept('A', 10)).toBe(true);
  });
});
