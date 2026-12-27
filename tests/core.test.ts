import { describe, expect, it } from 'vitest';
import { addItem, billTotals, setQty } from '../src/core/bill';
import { amountInWords, formatINR } from '../src/core/money';
import { buildReceipt } from '../src/core/print';
import { searchItems } from '../src/core/search';
import { defaultSettings, emptyBill, type Item } from '../src/core/types';
import { validateInventory } from '../src/data/storage';

const items: Item[] = [
  { id: 'a', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: ['16a switch'], pricePaise: 14500, unit: 'pc', active: true },
  { id: 'b', name: 'LED Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: ['tubelight', 'tl'], pricePaise: 31000, unit: 'pc', active: true },
  { id: 'c', name: 'Old Fan', brand: 'Crompton', category: 'Fan', model: '', aliases: [], pricePaise: 100, unit: 'pc', active: false },
];

describe('money', () => {
  it('formats paise with Indian grouping', () => {
    expect(formatINR(153000)).toBe('₹1,530.00');
    expect(formatINR(50)).toBe('₹0.50');
  });
  it('spells amounts incl. lakh', () => {
    expect(amountInWords(153000)).toBe('One Thousand Five Hundred Thirty');
    expect(amountInWords(10000000)).toBe('One Lakh');
    expect(amountInWords(0)).toBe('Zero');
  });
});

describe('search', () => {
  it('finds alias and excludes inactive', () => {
    expect(searchItems(items, 'tubelight').map((i) => i.id)).toEqual(['b']);
    expect(searchItems(items, 'fan')).toEqual([]);
    expect(searchItems(items, 'ANCHOR 16a').map((i) => i.id)).toEqual(['a']);
  });

  it('matches ASR misspellings by edit distance ("baton" -> "Batten")', () => {
    const stock: Item[] = [
      { id: 'd', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten', 'tube holder'], pricePaise: 8500, unit: 'pc', active: true },
      { id: 'e', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 185000, unit: 'pc', active: true },
    ];
    expect(searchItems(stock, 'Anchor baton holder for tube').map((i) => i.id)).toContain('d');
    expect(searchItems(stock, 'anchor baton holder')[0].id).toBe('d');
    // Nonsense and short-token queries must not fuzzy-match anything.
    expect(searchItems(stock, 'xyzqq plover')).toEqual([]);
    expect(searchItems(stock, 'fm')).toEqual([]);
  });
});

describe('bill totals', () => {
  it('line qty and tax-inclusive breakup', () => {
    let bill = addItem(emptyBill(1), items[0]);
    bill = setQty(bill, 0, 2);
    const t = billTotals(bill, { ...defaultSettings, taxPercent: 18, taxInclusive: true });
    expect(t.subtotalPaise).toBe(29000);
    expect(t.taxPaise + t.taxablePaise).toBe(29000);
    expect(t.totalPaise).toBe(29000);
  });
  it('tax-exclusive adds tax on top and respects discount', () => {
    let bill = addItem(emptyBill(1), items[1]);
    bill = { ...bill, discountPaise: 1000 };
    const t = billTotals(bill, { ...defaultSettings, taxPercent: 10, taxInclusive: false });
    expect(t.totalPaise).toBe(33000); // 30000 - 1000 + 10%
  });
  it('qty 0 removes line', () => {
    const bill = setQty(addItem(emptyBill(1), items[0]), 0, 0);
    expect(bill.lines).toHaveLength(0);
  });
});

describe('receipt + inventory validation', () => {
  it('builds 80mm receipt model', () => {
    const r = buildReceipt(addItem(emptyBill(1042), items[0]), defaultSettings);
    expect(r.billLabel).toContain('1042');
    expect(r.lines[0].amountPaise).toBe(14500);
    expect(r.totalInWords).toContain('One Hundred Forty Five');
  });
  it('rejects malformed inventory rows', () => {
    expect(validateInventory([{ id: 'x' }, items[0]])).toHaveLength(1);
    expect(validateInventory('nope')).toEqual([]);
  });
});
