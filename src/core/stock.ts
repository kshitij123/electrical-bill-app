import { isPakka } from './types';
import type { Bill, Item, Purchase, SalesReturn, StockAdjustment } from './types';

export interface StockMovement { dateISO: string; label: string; qtyDelta: number; balanceAfter: number; }
export interface ItemStock { item: Item; tracked: boolean; qty: number; low: boolean; movements: StockMovement[]; }

export interface StockData { bills: Bill[]; purchases: Purchase[]; returns: SalesReturn[]; adjustments: StockAdjustment[]; }

/** Derived stock: openingStockQty base (when set) + purchases/returns/adjustments in − pakka sales out. कच्चा never moves stock. */
export function computeStock(items: Item[], data: StockData): Map<string, ItemStock> {
  const raw = new Map<string, Array<{ dateISO: string; label: string; qtyDelta: number }>>();
  const push = (itemId: string, dateISO: string, label: string, qtyDelta: number) => {
    const arr = raw.get(itemId) ?? [];
    arr.push({ dateISO, label, qtyDelta });
    raw.set(itemId, arr);
  };
  for (const p of data.purchases) for (const l of p.lines) push(l.itemId, p.date, `खरीद${p.billRef ? ` (${p.billRef})` : ''}`, l.qty);
  for (const b of data.bills) {
    if (!isPakka(b)) continue;
    for (const l of b.lines) push(l.itemId, b.savedAt || b.createdAt, `बिल #${b.number}`, -l.qty);
  }
  for (const r of data.returns) for (const l of r.lines) push(l.itemId, r.date, `वापसी${r.billNumber ? ` (#${r.billNumber})` : ''}`, l.qty);
  for (const a of data.adjustments) push(a.itemId, a.date, a.note?.trim() || 'स्टॉक मिलान', a.qtyDelta);

  const out = new Map<string, ItemStock>();
  for (const item of items) {
    const movementsRaw = (raw.get(item.id) ?? []).sort((x, y) => (x.dateISO < y.dateISO ? -1 : x.dateISO > y.dateISO ? 1 : 0));
    const hasOpening = typeof item.openingStockQty === 'number';
    const tracked = hasOpening || movementsRaw.length > 0;
    let balance = hasOpening ? (item.openingStockQty as number) : 0;
    const movements: StockMovement[] = movementsRaw.map((m) => { balance += m.qtyDelta; return { ...m, balanceAfter: balance }; });
    const threshold = item.lowStockQty ?? 5;
    out.set(item.id, { item, tracked, qty: balance, low: tracked && balance <= threshold, movements });
  }
  return out;
}

export function lowStockItems(items: Item[], data: StockData): ItemStock[] {
  return [...computeStock(items, data).values()].filter((s) => s.low).sort((a, b) => a.qty - b.qty);
}
