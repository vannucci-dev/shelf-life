/**
 * A camera sees the same barcode on many frames in a row, so the scanner only
 * counts a code when it comes back into view. A code counts again once it has
 * been out of sight for `gapMs`, which lets the user scan two tins of the same
 * beans by moving one away and bringing the next in.
 */
export function createDetectionFilter(gapMs = 1500) {
  const lastSeen = new Map<string, number>();
  return {
    /** Call with every code seen on a frame. True when it should count as a new scan. */
    accept(code: string, now: number): boolean {
      const previous = lastSeen.get(code);
      lastSeen.set(code, now);
      return previous === undefined || now - previous > gapMs;
    },
    /** Forget everything, e.g. after the tray is cleared. */
    reset() {
      lastSeen.clear();
    },
  };
}
