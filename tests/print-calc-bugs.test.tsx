// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ReceiptPreview from '../src/components/ReceiptPreview';
import { buildReceipt } from '../src/core/print';
import { defaultSettings, emptyBill, type Bill, type Settings } from '../src/core/types';

afterEach(() => cleanup());

const settings = (patch: Partial<Settings> = {}): Settings => ({ ...defaultSettings, ...patch });

// The exact EB1056 पक्का from the user's screenshot: 2×1850 + 1×1799 = 5499.
const eb1056: Bill = {
  ...emptyBill(1056, '2026-12-27T18:53:49.000Z', { customerName: 'Lakshmangarh wala' }, 'pakka'),
  id: 'EB-1056-pakka', savedAt: '2026-12-27T18:53:49.000Z',
  lines: [
    { itemId: 'cr1', name: 'Ceiling Fan 1200mm', brand: 'Crompton', model: '1200mm / 48in', category: 'Fan', unit: 'pc', ratePaise: 185000, qty: 2 },
    { itemId: 'hv1', name: 'Ceiling Fan 1200mm', brand: 'Havells', model: '1200mm / 48in', category: 'Fan', unit: 'pc', ratePaise: 179900, qty: 1 },
  ],
  discountPaise: 0,
};

describe('receipt tax breakup (inclusive 18% must add up on screen)', () => {
  it('regression: taxable + tax = grand total, so the printed breakup cannot read 5,499 + 838.83 ≠ 5,499', () => {
    const r = buildReceipt(eb1056, settings({ taxPercent: 18, taxInclusive: true }));
    expect(r.subtotalPaise).toBe(549900);
    expect(r.taxablePaise).toBe(466017); // 5499 × 100/118
    expect(r.taxPaise).toBe(83883);
    expect(r.totalPaise).toBe(549900);
    expect(r.taxablePaise + r.taxPaise).toBe(r.totalPaise);
  });

  it('regression: receipt preview shows the कर-योग्य राशि row with 4,660.17', () => {
    render(<ReceiptPreview receipt={buildReceipt(eb1056, settings({ taxPercent: 18, taxInclusive: true }))} />);
    expect(screen.getByText(/कर-योग्य/)).toBeTruthy();
    expect(screen.getByText(/4,660\.17/)).toBeTruthy();
    // ₹5,499.00 appears as both subtotal and grand total in inclusive mode.
    expect(screen.getAllByText(/5,499\.00/).length).toBeGreaterThanOrEqual(2);
  });

  it('exclusive tax: taxable is subtotal minus discount and taxable + tax = grand total', () => {
    const r = buildReceipt({ ...eb1056, discountPaise: 10000 }, settings({ taxPercent: 18, taxInclusive: false }));
    expect(r.taxablePaise).toBe(539900);
    expect(r.taxablePaise + r.taxPaise).toBe(r.totalPaise);
    expect(r.totalPaise).toBe(539900 + Math.round((539900 * 18) / 100));
  });

  it('inclusive with discount: taxable is extracted from the discounted amount', () => {
    const bill: Bill = { ...eb1056, lines: [eb1056.lines[0]], discountPaise: 1000 }; // 3700 − 10 = 3690 gross
    const r = buildReceipt(bill, settings({ taxPercent: 18, taxInclusive: true }));
    expect(r.totalPaise).toBe(369000);
    expect(r.taxablePaise + r.taxPaise).toBe(r.totalPaise);
    expect(r.taxablePaise).toBe(Math.round((369000 * 100) / 118));
  });

  it('zero tax: taxable equals grand total and tax is 0', () => {
    const r = buildReceipt(eb1056, settings({ taxPercent: 0 }));
    expect(r.taxPaise).toBe(0);
    expect(r.taxablePaise).toBe(r.totalPaise);
  });
});

describe('saved-bill preview must use the snapshot, not today\'s tax settings', () => {
  it('regression: "as saved" receipt keeps its saved total/tax even after settings change to 28% exclusive', () => {
    const saved: Bill = { ...eb1056, totalPaise: 549900, taxPaise: 83883, taxablePaise: 466017 };
    const r = buildReceipt(saved, settings({ taxPercent: 28, taxInclusive: false }));
    expect(r.totalPaise).toBe(549900);
    expect(r.taxPaise).toBe(83883);
    expect(r.taxablePaise).toBe(466017);
    expect(r.totalInWords).toContain('Five Thousand Four Hundred Ninety Nine');
  });

  it('regression: snapshot total without tax snapshots still derives taxable = total − tax from the snapshot tax', () => {
    const saved: Bill = { ...eb1056, totalPaise: 549900, taxPaise: 83883 };
    const r = buildReceipt(saved, settings({ taxPercent: 28, taxInclusive: false }));
    expect(r.taxablePaise).toBe(466017);
    expect(r.taxablePaise + r.taxPaise).toBe(r.totalPaise);
  });
});
