import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Item } from '../domain';
import { csvField, exportFileName, itemsToCsv, toJsonExport } from './exportData';

const item = (overrides: Partial<Item>): Item => ({
  id: 'id-1',
  owner_id: 'local',
  created_at: '2026-11-30T09:00:00.000Z',
  updated_at: '2026-11-30T09:00:00.000Z',
  name: 'Milk',
  location: 'fridge',
  expiry_kind: 'use_by',
  source: 'manual',
  status: 'active',
  ...overrides,
});

describe('csvField', () => {
  it('leaves plain values alone and blanks missing ones', () => {
    expect(csvField('Milk')).toBe('Milk');
    expect(csvField(2)).toBe('2');
    expect(csvField(undefined)).toBe('');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvField('Beans, tinned')).toBe('"Beans, tinned"');
    expect(csvField('The "good" ham')).toBe('"The ""good"" ham"');
    expect(csvField('line one\nline two')).toBe('"line one\nline two"');
  });

  it('stops text being read as a spreadsheet formula', () => {
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField('@sum')).toBe("'@sum");
    expect(csvField(-1)).toBe('-1'); // numbers are not text
  });
});

describe('itemsToCsv', () => {
  it('writes a header and one row per item, with a BOM and CRLF', () => {
    const csv = itemsToCsv([
      item({
        quantity: 2,
        unit: 'pints',
        expiry_date: '2026-12-03',
        effective_expiry: '2026-12-03',
      }),
      item({
        id: 'id-2',
        name: 'Rice, basmati',
        location: 'pantry',
        expiry_kind: 'none',
        status: 'consumed',
        finished_at: '2026-12-01T08:00:00.000Z',
      }),
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toEqual([
      'name,location,quantity,unit,expiry_date,expiry_kind,effective_expiry,opened_at,category,status,notes,source,created_at,finished_at',
      'Milk,fridge,2,pints,2026-12-03,use_by,2026-12-03,,,active,,manual,2026-11-30T09:00:00.000Z,',
      '"Rice, basmati",pantry,,,,none,,,,consumed,,manual,2026-11-30T09:00:00.000Z,2026-12-01T08:00:00.000Z',
      '',
    ]);
  });

  it('writes just the header when there are no items', () => {
    expect(itemsToCsv([]).slice(1)).toBe(
      'name,location,quantity,unit,expiry_date,expiry_kind,effective_expiry,opened_at,category,status,notes,source,created_at,finished_at\r\n',
    );
  });
});

describe('toJsonExport', () => {
  it('includes the settings, the items and when it was made', () => {
    const milk = item({});
    const parsed = JSON.parse(toJsonExport([milk], DEFAULT_SETTINGS, '2026-12-01T19:00:00.000Z'));
    expect(parsed).toEqual({
      app: 'shelf-life',
      format_version: 1,
      exported_at: '2026-12-01T19:00:00.000Z',
      settings: { ...DEFAULT_SETTINGS },
      items: [milk],
      saved_recipes: [],
    });
  });

  it('includes saved recipes', () => {
    const recipe = {
      id: 'r1',
      owner_id: 'local',
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
      title: 'Tomato soup',
      ingredients: [{ name: 'tomatoes', quantity: '6' }],
      steps: [],
      tags: ['soup'],
      source: 'url' as const,
      source_url: 'https://www.bbcgoodfood.com/recipes/tomato-soup',
    };
    const parsed = JSON.parse(toJsonExport([], DEFAULT_SETTINGS, '2026-12-01T19:00:00Z', [recipe]));
    expect(parsed.saved_recipes).toEqual([recipe]);
  });
});

it('names files by date', () => {
  expect(exportFileName('2026-12-01', 'csv')).toBe('shelf-life-2026-12-01.csv');
  expect(exportFileName('2026-12-01', 'json')).toBe('shelf-life-2026-12-01.json');
});
