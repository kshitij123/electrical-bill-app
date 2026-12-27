import { describe, expect, it } from 'vitest';
import { categoriesOf, searchItems } from '../src/core/search';
import type { Item } from '../src/core/types';

const items: Item[] = [
  { id: 'sw1', name: 'Switch 16A 1-Module', brand: 'Anchor', category: 'Switch', model: '16A 1-way', aliases: ['switch board', '16a switch'], pricePaise: 14500, unit: 'pc', active: true },
  { id: 'sw2', name: 'Switch 6A', brand: 'Legrand', category: 'Switch', model: '6A', aliases: [], pricePaise: 9000, unit: 'pc', active: true },
  { id: 'tl1', name: 'LED Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: ['tubelight', 'TL', 'tube light'], pricePaise: 31000, unit: 'pc', active: true },
  { id: 'fan1', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 210000, unit: 'pc', active: true },
  { id: 'fan-old', name: 'Ceiling Fan Vintage', brand: 'Usha', category: 'Fan', model: '900mm', aliases: ['pankha purana'], pricePaise: 100000, unit: 'pc', active: false },
  { id: 'wire1', name: 'Copper Wire 1.5mm 90m', brand: 'Polycab', category: 'Wire', model: '1.5mm', aliases: ['taar', 'cable'], pricePaise: 540000, unit: 'pc', active: true },
];

const ids = (r: Item[]) => r.map((i) => i.id);

describe('searchItems', () => {
  it('empty query returns all active items sorted by name', () => {
    const r = searchItems(items, '');
    expect(ids(r)).toEqual(['fan1', 'wire1', 'tl1', 'sw1', 'sw2']); // localeCompare: "Switch 16A…" < "Switch 6A"
  });

  it('whitespace-only query behaves like empty', () => {
    expect(searchItems(items, '   ')).toHaveLength(5);
  });

  it('matches by name, brand, model, category and alias (case/punctuation-insensitive)', () => {
    expect(ids(searchItems(items, 'ANCHOR'))).toContain('sw1');
    expect(ids(searchItems(items, '1200mm'))).toContain('fan1');
    expect(ids(searchItems(items, 'pankha'))).toEqual(['fan1']); // inactive alias twin excluded
    expect(ids(searchItems(items, 'taar'))).toEqual(['wire1']);
    expect(ids(searchItems(items, 'Cable!'))).toEqual(['wire1']);
    expect(ids(searchItems(items, 'tubelight'))).toEqual(['tl1']);
  });

  it('compact match: "tubelight" hits "tube light", cross-field brand+model works', () => {
    expect(ids(searchItems(items, 'tubelight'))).toEqual(['tl1']);
    expect(ids(searchItems(items, 'anchor 16a'))).toEqual(['sw1']);
    expect(ids(searchItems(items, 'philips 20w'))).toEqual(['tl1']);
  });

  it('category filter restricts results and composes with query', () => {
    expect(ids(searchItems(items, '', 'Fan'))).toEqual(['fan1']);
    expect(ids(searchItems(items, 'switch', 'Switch'))).toEqual(expect.arrayContaining(['sw1', 'sw2']));
    expect(searchItems(items, 'switch', 'Fan')).toEqual([]);
    expect(searchItems(items, '', 'NoSuchCategory')).toEqual([]);
  });

  it('inactive items never appear, even on exact name match', () => {
    expect(searchItems(items, 'vintage')).toEqual([]);
    expect(searchItems(items, 'usha')).toEqual([]);
  });

  it('nonsense queries return nothing (no fuzzy false positives)', () => {
    expect(searchItems(items, 'xyzqq plover')).toEqual([]);
    expect(searchItems(items, 'zzzzzz')).toEqual([]);
  });

  it('ranks a direct name/alias hit above a weaker token hit', () => {
    const r = searchItems(items, 'switch 16a');
    expect(r[0].id).toBe('sw1');
  });
});

describe('categoriesOf', () => {
  it('returns All plus sorted unique active categories', () => {
    expect(categoriesOf(items)).toEqual(['All', 'Fan', 'Switch', 'Tubelight', 'Wire']);
  });

  it('handles empty inventory', () => {
    expect(categoriesOf([])).toEqual(['All']);
    expect(searchItems([], 'anything')).toEqual([]);
  });
});
