import { describe, expect, it } from 'vitest';
import { addItem, billTotals, removeLine, setQty, setRate } from '../src/core/bill';
import { defaultSettings, emptyBill, type Item } from '../src/core/types';

const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true };
const tl: Item = { id: 'tl1', name: 'Tube Light', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: [], pricePaise: 31000, unit: 'pc', active: true };

describe('addItem', () => {
  it('adds a new line at qty 1 with the item snapshot', () => {
    const b = addItem(emptyBill(1), sw);
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', ratePaise: 14500, qty: 1 });
  });

  it('merges into the existing line when the rate is unchanged', () => {
    let b = addItem(emptyBill(1), sw);
    b = addItem(b, sw);
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0].qty).toBe(2);
  });

  it('creates a separate line when the rate was negotiated down', () => {
    let b = setRate(addItem(emptyBill(1), sw), 0, 12000);
    b = addItem(b, sw); // back at list price → second line, first line untouched
    expect(b.lines).toHaveLength(2);
    expect(b.lines.map((l) => [l.ratePaise, l.qty])).toEqual([[12000, 1], [14500, 1]]);
  });

  it('does not mutate the original bill', () => {
    const b0 = emptyBill(1);
    const b1 = addItem(b0, sw);
    expect(b0.lines).toHaveLength(0);
    expect(b1).not.toBe(b0);
  });
});

describe('setQty / setRate / removeLine', () => {
  it('setQty floors fractions and qty 0 removes the line', () => {
    let b = setQty(addItem(emptyBill(1), sw), 0, 3.9);
    expect(b.lines[0].qty).toBe(3);
    b = setQty(b, 0, 0);
    expect(b.lines).toHaveLength(0);
  });

  it('setQty ignores negative and non-finite values', () => {
    const b = addItem(emptyBill(1), sw);
    expect(setQty(b, 0, -1)).toBe(b);
    expect(setQty(b, 0, NaN)).toBe(b);
    expect(setQty(b, 0, Infinity)).toBe(b);
  });

  it('setRate rounds to paise and ignores negative/non-finite', () => {
    const b = addItem(emptyBill(1), sw);
    expect(setRate(b, 0, 12000.6).lines[0].ratePaise).toBe(12001);
    expect(setRate(b, 0, -5)).toBe(b);
    expect(setRate(b, 0, NaN)).toBe(b);
    expect(setRate(b, 0, 0).lines[0].ratePaise).toBe(0);
  });

  it('removeLine removes only the targeted index; out-of-range is a no-op copy', () => {
    let b = addItem(addItem(emptyBill(1), sw), tl);
    b = removeLine(b, 0);
    expect(b.lines.map((l) => l.itemId)).toEqual(['tl1']);
    expect(removeLine(b, 99).lines).toHaveLength(1);
  });
});

describe('billTotals edge cases', () => {
  const inclusive = { ...defaultSettings, taxPercent: 18, taxInclusive: true };
  const exclusive = { ...defaultSettings, taxPercent: 10, taxInclusive: false };

  it('empty bill totals are all zero', () => {
    expect(billTotals(emptyBill(1), inclusive)).toEqual({
      subtotalPaise: 0, discountPaise: 0, taxablePaise: 0, taxPaise: 0, totalPaise: 0,
    });
  });

  it('discount larger than subtotal clamps to the subtotal (total never negative)', () => {
    const b = { ...addItem(emptyBill(1), sw), discountPaise: 999999 };
    const t = billTotals(b, exclusive);
    expect(t.discountPaise).toBe(14500);
    expect(t.totalPaise).toBe(0);
  });

  it('negative discount is treated as zero', () => {
    const b = { ...addItem(emptyBill(1), sw), discountPaise: -5000 };
    expect(billTotals(b, exclusive).discountPaise).toBe(0);
  });

  it('0% tax: exclusive mode adds nothing', () => {
    const b = addItem(emptyBill(1), sw);
    const t = billTotals(b, { ...exclusive, taxPercent: 0 });
    expect(t.taxPaise).toBe(0);
    expect(t.totalPaise).toBe(14500);
  });

  it('inclusive split always sums back to the after-discount amount', () => {
    let b = addItem(addItem(emptyBill(1), sw), tl);
    b = { ...b, discountPaise: 777 };
    const t = billTotals(b, inclusive);
    expect(t.taxablePaise + t.taxPaise).toBe(t.subtotalPaise - 777);
    expect(t.totalPaise).toBe(t.subtotalPaise - 777);
  });

  it('multi-line subtotal sums qty × rate per line', () => {
    let b = addItem(emptyBill(1), sw);
    b = setQty(b, 0, 2);
    b = addItem(b, tl);
    expect(billTotals(b, inclusive).subtotalPaise).toBe(2 * 14500 + 31000);
  });
});
