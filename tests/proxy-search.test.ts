import { describe, expect, it } from 'vitest';

// @ts-ignore - plain .mjs server module, no types
import { dropSubsetLines, searchInventory } from '../server/proxy.mjs';

const items = [
  { id: 'tube-batten-holder', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten', 'tube holder'], pricePaise: 8500, active: true },
  { id: 'fan-crompton', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 185000, active: true },
  { id: 'old-fan', name: 'Old Fan', brand: 'Usha', category: 'Fan', model: '', aliases: [], pricePaise: 100, active: false },
];

describe('proxy searchInventory (agent tool)', () => {
  it('finds the batten holder from the ASR misspelling "baton"', () => {
    const r = searchInventory(items, 'Anchor baton holder for tube');
    expect(r.map((x: { id: string }) => x.id)).toContain('tube-batten-holder');
  });

  it('drops subset fragment lines but keeps disjoint items', () => {
    const lines = [
      { itemId: 'tube-batten-holder', quantity: 2, spokenText: 'Anchor baton holder for tube' },
      { itemId: 'tl', quantity: 2, spokenText: 'tube' },
      { itemId: 'sw', quantity: 1, spokenText: 'anchor switch' },
    ];
    expect(dropSubsetLines(lines).map((l: { itemId: string }) => l.itemId)).toEqual(['tube-batten-holder', 'sw']);
  });

  it('still ranks exact matches and excludes inactive items', () => {
    expect(searchInventory(items, 'batten holder')[0].id).toBe('tube-batten-holder');
    expect(searchInventory(items, 'usha fan').map((x: { id: string }) => x.id)).not.toContain('old-fan');
    expect(searchInventory(items, 'xyzqq')).toEqual([]);
  });
});
