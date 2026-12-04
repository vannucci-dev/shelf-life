import { describe, expect, it, vi } from 'vitest';
import rules from '../../../src/domain/shelf-life-rules.json';
import { CATEGORIES } from './categories';
import {
  buildModelRequest,
  ExtractTimeoutError,
  ITEMS_OUTPUT_SCHEMA,
  normaliseDate,
  normaliseItems,
  parseRequest,
  plausibleExpiry,
  runExtraction,
  sniffMediaType,
  type ExtractInput,
  type ModelReply,
} from './extract';

const TODAY = '2026-12-04';
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
// "RIFF" + 4 size bytes + "WEBPVP8 "
const WEBP = btoa('RIFF\x24\x00\x00\x00WEBPVP8 ');

const input = (mode: ExtractInput['mode'] = 'items'): ExtractInput => ({
  mode,
  image: JPEG,
  mediaType: 'image/jpeg',
});

const milk = {
  name: 'Semi-skimmed milk',
  brand: 'Cravendale',
  category: 'milk',
  quantity: 2,
  unit: 'l',
  expiry_date: '2026-12-09',
  expiry_kind: 'use_by',
  expiry_text: 'USE BY 09 DEC',
  suggested_location: 'fridge',
  confidence: { name: 0.95, expiry_date: 0.9 },
};

describe('categories', () => {
  it('match the shelf-life rules', () => {
    const fromRules = [...new Set(rules.rules.map((r) => r.category))].sort();
    expect([...CATEGORIES].sort()).toEqual(fromRules);
  });

  it('are offered to the model as the only choices', () => {
    const category = ITEMS_OUTPUT_SCHEMA.properties.items.items.properties.category;
    expect(category.anyOf[0].enum).toEqual([...CATEGORIES]);
  });
});

describe('parseRequest', () => {
  it('accepts a JPEG and defaults to items mode', () => {
    expect(parseRequest({ image: JPEG })).toEqual({
      ok: true,
      input: { mode: 'items', image: JPEG, mediaType: 'image/jpeg' },
    });
  });

  it('takes the media type from the bytes and strips a data URL prefix', () => {
    const parsed = parseRequest({ mode: 'date', image: `data:image/jpeg;base64,${PNG}` });
    expect(parsed).toEqual({
      ok: true,
      input: { mode: 'date', image: PNG, mediaType: 'image/png' },
    });
  });

  it('recognises WebP', () => {
    expect(sniffMediaType(WEBP)).toBe('image/webp');
  });

  it.each([
    [null, 400],
    [{}, 400],
    [{ image: JPEG, mode: 'receipt' }, 400],
    [{ image: 'not base64!' }, 400],
    [{ image: btoa('GIF89a....') }, 400],
    [{ image: '/9j/' + 'A'.repeat(7_000_000) }, 413],
  ])('rejects %#', (body, status) => {
    const parsed = parseRequest(body);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.status).toBe(status);
  });
});

describe('plausibleExpiry', () => {
  it.each([
    ['2026-12-09', '2026-12-09'],
    ['2031-03-31', '2031-03-31'], // tins and spices can run for years
    ['2026-02-30', null], // not a real date
    ['09/12/2026', null], // not ISO
    ['1999-01-01', null], // a misread
    ['2045-01-01', null],
    [null, null],
  ])('%s → %s', (value, expected) => {
    expect(plausibleExpiry(value, TODAY)).toBe(expected);
  });
});

describe('normaliseItems', () => {
  it('passes a clean answer through', () => {
    expect(normaliseItems({ items: [milk] }, TODAY)).toEqual([milk]);
  });

  it('cleans up the fields a schema cannot police', () => {
    const [item] = normaliseItems(
      {
        items: [
          {
            ...milk,
            name: '  Semi-skimmed\n milk ',
            brand: '',
            category: 'dairy',
            quantity: 0,
            expiry_date: '2026-13-01',
            confidence: { name: 95, expiry_date: 0.9 },
          },
        ],
      },
      TODAY,
    )!;
    expect(item).toMatchObject({
      name: 'Semi-skimmed milk',
      brand: null,
      category: null,
      quantity: null,
      unit: null,
      expiry_date: null,
      expiry_kind: 'none',
      confidence: { name: 0.95, expiry_date: 0 },
    });
  });

  it('treats an unlabelled date as best before', () => {
    const [item] = normaliseItems({ items: [{ ...milk, expiry_kind: 'none' }] }, TODAY)!;
    expect(item!.expiry_kind).toBe('best_before');
  });

  it('skips entries without a name and caps the list', () => {
    const items = normaliseItems(
      { items: [{ ...milk, name: ' ' }, 'junk', ...Array(40).fill(milk)] },
      TODAY,
    )!;
    expect(items).toHaveLength(30);
  });

  it('falls back to safe values for out-of-range enums', () => {
    const [item] = normaliseItems(
      { items: [{ ...milk, suggested_location: 'garage', expiry_kind: 'sell_by' }] },
      TODAY,
    )!;
    expect(item).toMatchObject({ suggested_location: 'pantry', expiry_kind: 'best_before' });
  });

  it('returns null when the shape is wrong', () => {
    expect(normaliseItems([milk], TODAY)).toBeNull();
  });
});

describe('normaliseDate', () => {
  it('reads a date answer', () => {
    expect(
      normaliseDate(
        {
          expiry_date: '2027-03-31',
          expiry_kind: 'best_before',
          expiry_text: 'BBE 03/27',
          confidence: 0.8,
        },
        TODAY,
      ),
    ).toEqual({
      expiry_date: '2027-03-31',
      expiry_kind: 'best_before',
      expiry_text: 'BBE 03/27',
      confidence: 0.8,
    });
  });

  it('reports no date with zero confidence', () => {
    expect(
      normaliseDate(
        { expiry_date: null, expiry_kind: 'use_by', expiry_text: null, confidence: 0.9 },
        TODAY,
      ),
    ).toEqual({ expiry_date: null, expiry_kind: 'none', expiry_text: null, confidence: 0 });
  });
});

describe('buildModelRequest', () => {
  it('uses the items prompt and tells the model the date', () => {
    const request = buildModelRequest(input(), TODAY);
    expect(request.system).toMatch(/list each distinct food product/);
    expect(request.text).toContain('Today is 2026-12-04');
    expect(request.mediaType).toBe('image/jpeg');
  });

  it('uses the date-only prompt and schema in date mode', () => {
    const request = buildModelRequest(input('date'), TODAY);
    expect(request.system).toMatch(/expiry date printed on one food product/);
    expect(request.schema).toHaveProperty('required', [
      'expiry_date',
      'expiry_kind',
      'expiry_text',
      'confidence',
    ]);
  });
});

describe('runExtraction', () => {
  const reply = (over: Partial<ModelReply> = {}): ModelReply => ({
    stopReason: 'end_turn',
    text: JSON.stringify({ items: [milk] }),
    model: 'claude-opus-5-5',
    ...over,
  });

  it('returns the cleaned items', async () => {
    const callModel = vi.fn(async () => reply());
    await expect(runExtraction(callModel, input(), TODAY)).resolves.toEqual({
      status: 'ok',
      mode: 'items',
      items: [milk],
      model: 'claude-opus-5-5',
    });
    expect(callModel).toHaveBeenCalledOnce();
  });

  it('returns the date in date mode', async () => {
    const text = JSON.stringify({
      expiry_date: '2026-12-12',
      expiry_kind: 'use_by',
      expiry_text: 'USE BY 12 DEC',
      confidence: 0.92,
    });
    const result = await runExtraction(async () => reply({ text }), input('date'), TODAY);
    expect(result).toMatchObject({
      status: 'ok',
      mode: 'date',
      date: { expiry_date: '2026-12-12' },
    });
  });

  it.each([
    ['a refusal', reply({ stopReason: 'refusal', text: '' })],
    ['a cut-off answer', reply({ stopReason: 'max_tokens', text: '{"items": [' })],
    ['invalid JSON', reply({ text: 'Sorry, I can’t read that.' })],
    ['the wrong shape', reply({ text: '[]' })],
  ])('reports %s as unreadable', async (_, answer) => {
    await expect(runExtraction(async () => answer, input(), TODAY)).resolves.toEqual({
      status: 'unreadable',
    });
  });

  it('reports a timeout', async () => {
    const callModel = async () => {
      throw new ExtractTimeoutError();
    };
    await expect(runExtraction(callModel, input(), TODAY)).resolves.toEqual({ status: 'timeout' });
  });

  it('reports other failures as unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const callModel = async () => {
      throw new Error('500 from the API');
    };
    await expect(runExtraction(callModel, input(), TODAY)).resolves.toEqual({
      status: 'unavailable',
    });
  });
});
