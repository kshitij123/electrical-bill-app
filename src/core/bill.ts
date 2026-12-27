import type { Bill, BillLine, Item, Settings } from './types';

/**
 * Add an item to a bill. The selling price comes from the shopkeeper's speech
 * (`ratePaise` override); inventory price is only a legacy fallback, and a
 * priceless item with no spoken rate lands at ₹0 for the shopkeeper to fill.
 */
export function addItem(bill: Bill, item: Item, ratePaise?: number): Bill {
  const raw = ratePaise ?? item.pricePaise ?? 0;
  const rate = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  const existing = bill.lines.find((l) => l.itemId === item.id && l.ratePaise === rate);
  if (existing) {
    return { ...bill, lines: bill.lines.map((l) => (l === existing ? { ...l, qty: l.qty + 1 } : l)) };
  }
  const line: BillLine = {
    itemId: item.id, name: item.name, brand: item.brand, model: item.model, category: item.category,
    unit: item.unit, ratePaise: rate, qty: 1,
  };
  return { ...bill, lines: [...bill.lines, line] };
}

export function setQty(bill: Bill, index: number, qty: number): Bill {
  if (!Number.isFinite(qty) || qty < 0) return bill;
  if (qty === 0) return { ...bill, lines: bill.lines.filter((_, i) => i !== index) };
  return { ...bill, lines: bill.lines.map((l, i) => (i === index ? { ...l, qty: Math.floor(qty) } : l)) };
}

export function setRate(bill: Bill, index: number, ratePaise: number): Bill {
  if (!Number.isFinite(ratePaise) || ratePaise < 0) return bill;
  return { ...bill, lines: bill.lines.map((l, i) => (i === index ? { ...l, ratePaise: Math.round(ratePaise) } : l)) };
}

export function removeLine(bill: Bill, index: number): Bill {
  return { ...bill, lines: bill.lines.filter((_, i) => i !== index) };
}

/**
 * Apply actually-found quantities (from the returned picking slip, spoken or
 * typed) onto a bill by itemId: sets each found line's qty; 0 removes the line
 * (`setQty` semantics). Unknown itemIds are ignored here — callers add genuinely
 * new items via `addItem`. Quantities are floored and clamped to >= 0.
 */
export function applyFoundQuantities(bill: Bill, found: { itemId: string; qty: number }[]): Bill {
  let next = bill;
  for (const f of found) {
    const idx = next.lines.findIndex((l) => l.itemId === f.itemId);
    if (idx < 0) continue;
    const q = Number.isFinite(f.qty) ? Math.max(0, Math.floor(f.qty)) : 0;
    next = setQty(next, idx, q);
  }
  return next;
}

export interface BillTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}

export function billTotals(bill: Bill, settings: Settings): BillTotals {
  const subtotalPaise = bill.lines.reduce((s, l) => s + l.ratePaise * l.qty, 0);
  const discountPaise = Math.min(Math.max(0, Math.round(bill.discountPaise)), subtotalPaise);
  const afterDiscount = subtotalPaise - discountPaise;
  let taxPaise = 0;
  let taxablePaise = afterDiscount;
  if (settings.taxPercent > 0) {
    if (settings.taxInclusive) {
      taxablePaise = Math.round((afterDiscount * 100) / (100 + settings.taxPercent));
      taxPaise = afterDiscount - taxablePaise;
    } else {
      taxPaise = Math.round((afterDiscount * settings.taxPercent) / 100);
    }
  } else {
    taxablePaise = afterDiscount;
  }
  const totalPaise = settings.taxInclusive || settings.taxPercent <= 0 ? afterDiscount : afterDiscount + taxPaise;
  return { subtotalPaise, discountPaise, taxablePaise, taxPaise, totalPaise };
}
