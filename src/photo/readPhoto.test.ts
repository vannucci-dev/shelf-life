import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readTextOnDevice } from '../ocr/deviceOcr';
import { dateReadOutcome, readDate } from './readPhoto';
import type { ExtractRemote } from './remote';

// jsdom can't decode images; the resizing is covered in e2e.
vi.mock('./prepareImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./prepareImage')>()),
  prepareImage: vi.fn(async () => ({
    blob: new Blob(['jpeg'], { type: 'image/jpeg' }),
    width: 1568,
    height: 1176,
  })),
}));

const TODAY = '2026-12-12';
const photo = new Blob(['x'], { type: 'image/jpeg' });
const phone = vi.mocked(readTextOnDevice);

function claude(answer: Awaited<ReturnType<ExtractRemote['extract']>>) {
  const extract = vi.fn(async () => answer);
  return { remote: { extract } as unknown as ExtractRemote, extract };
}

const CLAUDE_DATE = {
  status: 'ok' as const,
  date: {
    expiry_date: '2027-03-14',
    expiry_kind: 'best_before' as const,
    expiry_text: 'BB 14 MAR 27',
    confidence: 0.9,
  },
};

beforeEach(() => {
  phone.mockReset();
  phone.mockResolvedValue(null);
});

describe('readDate', () => {
  it('uses a clear date read on the phone, without asking Claude', async () => {
    phone.mockResolvedValue('Ingredients: beans\nBEST BEFORE 14 MAR 2027\nL2345');
    const { remote, extract } = claude(CLAUDE_DATE);
    const result = await readDate(remote, photo, { today: TODAY });
    expect(result).toEqual({
      status: 'ok',
      source: 'phone',
      date: {
        expiry_date: '2027-03-14',
        expiry_kind: 'best_before',
        expiry_text: 'BEST BEFORE 14 MAR 2027',
        confidence: 0.95,
      },
    });
    expect(extract).not.toHaveBeenCalled();
  });

  it('asks Claude when the phone finds no date', async () => {
    phone.mockResolvedValue('Heinz Baked Beans 415g');
    const { remote, extract } = claude(CLAUDE_DATE);
    const result = await readDate(remote, photo, { today: TODAY });
    expect(result).toMatchObject({ status: 'ok', source: 'claude' });
    expect(extract).toHaveBeenCalledWith('date', expect.any(Blob));
  });

  it('asks Claude when the phone can’t run', async () => {
    const { remote, extract } = claude(CLAUDE_DATE);
    expect(await readDate(remote, photo, { today: TODAY })).toMatchObject({ source: 'claude' });
    expect(extract).toHaveBeenCalled();
  });

  it('asks Claude when the phone is unsure, but keeps its date if Claude can’t be reached', async () => {
    phone.mockResolvedValue('14/03 22:15');
    const { remote, extract } = claude({ status: 'offline' });
    const result = await readDate(remote, photo, { today: TODAY });
    expect(extract).toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'ok', source: 'phone' });
    if (result.status === 'ok') expect(result.date.confidence).toBeLessThan(0.7);
  });

  it('reads on the phone alone with no backend (signed out builds)', async () => {
    phone.mockResolvedValue('USE BY 18/12/26');
    expect(await readDate(null, photo, { today: TODAY })).toMatchObject({
      status: 'ok',
      source: 'phone',
      date: { expiry_date: '2026-12-18', expiry_kind: 'use_by' },
    });
    phone.mockResolvedValue('nothing here');
    expect(await readDate(null, photo, { today: TODAY })).toMatchObject({
      status: 'ok',
      source: 'phone',
      date: { expiry_date: null, expiry_kind: 'none' },
    });
  });

  it('goes straight to Claude for "Try harder"', async () => {
    const { remote, extract } = claude(CLAUDE_DATE);
    phone.mockResolvedValue('USE BY 18/12/26');
    const result = await readDate(remote, photo, { today: TODAY, claudeOnly: true });
    expect(phone).not.toHaveBeenCalled();
    expect(extract).toHaveBeenCalled();
    expect(result).toMatchObject({ source: 'claude' });
    expect(await readDate(null, photo, { claudeOnly: true })).toEqual({
      status: 'failed',
      failure: 'no_backend',
    });
  });
});

describe('dateReadOutcome', () => {
  it('says where the date was read, and asks to check a phone read', () => {
    expect(
      dateReadOutcome({
        status: 'ok',
        source: 'phone',
        date: {
          expiry_date: '2026-12-18',
          expiry_kind: 'use_by',
          expiry_text: 'USE BY 18/12/26',
          confidence: 0.9,
        },
      }),
    ).toEqual({
      patch: { expiry_date: '2026-12-18', expiry_kind: 'use_by' },
      message: 'Read “USE BY 18/12/26” on this device. Please check it.',
      warn: false,
      byPhone: true,
    });
    expect(dateReadOutcome({ ...CLAUDE_DATE, source: 'claude' }).message).toBe(
      'Read “BB 14 MAR 27”.',
    );
  });

  it('explains no date and failures', () => {
    expect(
      dateReadOutcome({
        status: 'ok',
        source: 'phone',
        date: { expiry_date: null, expiry_kind: 'none', expiry_text: null, confidence: 0 },
      }),
    ).toMatchObject({ patch: null, warn: true, byPhone: true });
    expect(dateReadOutcome({ status: 'failed', failure: 'offline' })).toMatchObject({
      patch: null,
      byPhone: false,
    });
  });
});
