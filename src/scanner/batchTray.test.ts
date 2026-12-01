import { beforeEach, describe, expect, it } from 'vitest';
import { batchTray } from './batchTray';

describe('batchTray', () => {
  beforeEach(() => batchTray.clear());

  it('adds codes in scan order and counts repeats', () => {
    batchTray.add('5000159484695', 'camera');
    batchTray.add('96385074', 'typed');
    batchTray.add('5000159484695', 'camera');
    expect(batchTray.get().map((e) => [e.code, e.count, e.source])).toEqual([
      ['5000159484695', 2, 'camera'],
      ['96385074', 1, 'typed'],
    ]);
  });

  it('removes an entry when its count drops to zero', () => {
    batchTray.add('96385074', 'camera');
    batchTray.setCount('96385074', 3);
    expect(batchTray.get()[0]?.count).toBe(3);
    batchTray.setCount('96385074', 0);
    expect(batchTray.get()).toEqual([]);
  });

  it('persists to sessionStorage and notifies subscribers', () => {
    let calls = 0;
    const unsubscribe = batchTray.subscribe(() => calls++);
    batchTray.add('96385074', 'camera');
    batchTray.remove('96385074');
    unsubscribe();
    batchTray.add('96385074', 'camera');
    expect(calls).toBe(2);
    expect(JSON.parse(sessionStorage.getItem('shelf-life:scan-tray')!)).toHaveLength(1);
  });
});
