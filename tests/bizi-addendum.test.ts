import { describe, expect, it } from 'vitest';
import { entriesForEvent, stockDeltasForEvent } from '../src/core/posting';
import { computeLedger, computeSupplierLedger, ageingForLedger, dueDateOfBill } from '../src/core/ledger';
import { computeStock, lowStockItems } from '../src/core/stock';
import { computeDayBook } from '../src/core/daybook';
import { buildGstRegister, gstTotals } from '../src/core/gst';
import { parseCsv, parseOpeningCsv, partyLedgerCsv, salesRegisterCsv, ageingCsv } from '../src/core/csv';
import { answerQuery, type ChatData } from '../src/core/chat';
import { parseChatTextOffline } from '../src/core/chatParse';
import { defaultSettings, type Bill, type Customer, type Item, type Purchase, type Supplier, type SupplierPayment } from '../src/core/types';

const NOW = new Date('2026-12-27T12:00:00Z');
const settings = { ...defaultSettings, shopState: 'Rajasthan', defaultCreditDays: 30 };
const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], creditDays: 30, state: 'Rajasthan', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 10, lowStockQty: 5 };
const line = (qty = 1, ratePaise = 10000) => ({ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise, qty });
const pakka = (number: number, date: string, over: Partial<Bill> = {}): Bill => ({
  id: `EB-${number}`, number, createdAt: date, savedAt: date, kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala', lines: [line()], totalPaise: 10000, taxablePaise: 8475, taxPaise: 1525, discountPaise: 0, ...over,
});

describe('posting engine (auto entries)', () => {
  it('kaccha creates no khata entry and moves no stock', () => {
    const k = pakka(1, '2026-12-01T10:00:00Z', { kind: 'kaccha', warehouseState: 'sent' });
    expect(entriesForEvent({ type: 'kaccha-saved', bill: k }, settings, lakshman)).toEqual([]);
    expect(stockDeltasForEvent({ type: 'pakka-saved', bill: k })).toEqual([]);
  });

  it('pakka auto-posts khata debit with due date and stock-out', () => {
    const b = pakka(2, '2026-12-01T10:00:00Z');
    const entries = entriesForEvent({ type: 'pakka-saved', bill: b }, settings, lakshman);
    expect(entries).toHaveLength(1);
    expect(entries[0].amountPaise).toBe(10000);
    expect(entries[0].label).toContain('31-12-2026'.slice(0, 2));
    expect(stockDeltasForEvent({ type: 'pakka-saved', bill: b })).toEqual([{ itemId: 'sw1', qtyDelta: -1 }]);
    // due date = bill date + creditDays(30)
    expect(dueDateOfBill(b, lakshman, settings).slice(0, 10)).toBe('2026-12-31');
  });

  it('advance auto-adjusts against the next bill (derived FIFO pool)', () => {
    const pay = { id: 'p1', customerId: 'c1', amountPaise: 15000, date: '2026-11-25T10:00:00Z', method: 'cash' as const, source: 'manual' as const, createdAt: '2026-11-25T10:00:00Z', updatedAt: '2026-11-25T10:00:00Z' };
    const before = computeLedger(lakshman, [pakka(1, '2026-12-01T10:00:00Z')], [pay], settings);
    expect(before.advancePaise).toBe(5000);
    expect(before.allocations[0].remainingPaise).toBe(0);
    const after = computeLedger(lakshman, [pakka(1, '2026-12-01T10:00:00Z'), pakka(2, '2026-12-10T10:00:00Z')], [pay], settings);
    expect(after.allocations[1].remainingPaise).toBe(5000); // advance settled ₹50 of bill 2
  });

  it('sales return credits khata and puts stock back', () => {
    const b = pakka(1, '2026-12-01T10:00:00Z');
    const ret = { id: 'r1', customerId: 'c1', billId: b.id, billNumber: 1, date: '2026-12-05T10:00:00Z', lines: [line(1)], amountPaise: 10000, createdAt: '2026-12-05T10:00:00Z' };
    const l = computeLedger(lakshman, [b], [], settings, [ret]);
    expect(l.duePaise).toBe(0);
    expect(l.entries.some((e) => e.kind === 'return')).toBe(true);
    expect(stockDeltasForEvent({ type: 'sales-return', ret })).toEqual([{ itemId: 'sw1', qtyDelta: 1 }]);
  });
});

describe('supplier ledger + stock', () => {
  const supplier: Supplier = { id: 's1', name: 'Anchor Distributor', phone: '9000000002', aliases: [], openingPaise: 5000000, openingDate: '2026-04-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const purchase: Purchase = { id: 'pur1', supplierId: 's1', supplierName: 'Anchor Distributor', date: '2026-12-01T10:00:00Z', billRef: 'INV-1', lines: [line(5, 8000)], totalPaise: 40000, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' };
  const spay: SupplierPayment = { id: 'sp1', supplierId: 's1', amountPaise: 20000, date: '2026-12-02T10:00:00Z', method: 'upi', source: 'manual', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z' };

  it('supplier due = opening owe + purchases − payments', () => {
    const l = computeSupplierLedger(supplier, [purchase], [spay]);
    expect(l.duePaise).toBe(5000000 + 40000 - 20000);
    expect(l.entries[0].kind).toBe('opening');
  });

  it('stock chain: opening 10 + purchase 5 − pakka sale 3 + return 1 = 13, kaccha ignored', () => {
    const bills = [
      pakka(1, '2026-12-02T10:00:00Z', { lines: [line(3)], totalPaise: 30000 }),
      pakka(2, '2026-12-03T10:00:00Z', { kind: 'kaccha', lines: [line(99)] }),
    ];
    const ret = { id: 'r1', customerId: 'c1', date: '2026-12-04T10:00:00Z', lines: [line(1)], amountPaise: 10000, createdAt: '2026-12-04T10:00:00Z' };
    const stock = computeStock([sw], { bills, purchases: [purchase], returns: [ret], adjustments: [] });
    expect(stock.get('sw1')?.qty).toBe(13);
    expect(stock.get('sw1')?.low).toBe(false);
  });

  it('low stock flags at/below threshold', () => {
    const bills = [pakka(1, '2026-12-02T10:00:00Z', { lines: [line(6)], totalPaise: 60000 })];
    const low = lowStockItems([sw], { bills, purchases: [], returns: [], adjustments: [] });
    expect(low.map((s) => s.item.id)).toEqual(['sw1']); // 10−6=4 <= 5
  });
});

describe('ageing, day book, GST', () => {
  it('ageing buckets by due date (bill date + 30d)', () => {
    const bills = [
      pakka(1, '2026-12-01T10:00:00Z'), // due Dec 31 -> not due on Dec 27
      pakka(2, '2026-11-01T10:00:00Z'), // due Dec 1 -> 26d -> 0-30
      pakka(3, '2026-09-01T10:00:00Z'), // due Oct 1 -> 87d -> 61-90
    ];
    const a = ageingForLedger(computeLedger(lakshman, bills, [], settings), settings, NOW);
    expect(a.notDuePaise).toBe(10000);
    expect(a.d0_30Paise).toBe(10000);
    expect(a.d61_90Paise).toBe(10000);
    expect(a.totalPaise).toBe(30000);
  });

  it('day book closing = opening + collections − supplier payments − expenses', () => {
    const data = {
      bills: [pakka(1, '2026-12-27T09:00:00Z')],
      payments: [
        { id: 'p0', customerId: 'c1', amountPaise: 7000, date: '2026-12-26T10:00:00Z', method: 'cash' as const, source: 'manual' as const, createdAt: '', updatedAt: '' },
        { id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'upi' as const, source: 'manual' as const, createdAt: '', updatedAt: '' },
      ],
      supplierPayments: [{ id: 'sp1', supplierId: 's1', amountPaise: 2000, date: '2026-12-27T11:00:00Z', method: 'cash' as const, source: 'manual' as const, createdAt: '', updatedAt: '' }],
      purchases: [], returns: [],
      expenses: [{ id: 'e1', date: '2026-12-27T12:00:00Z', amountPaise: 1000, note: 'खर्च', createdAt: '' }],
    };
    const d = computeDayBook('2026-12-27', data, settings);
    expect(d.openingCashPaise).toBe(7000);
    expect(d.closingCashPaise).toBe(7000 + 5000 - 2000 - 1000);
    expect(d.salesPaise).toBe(10000);
  });

  it('GST split: same state CGST/SGST halves, other state IGST', () => {
    const delhi: Customer = { ...lakshman, id: 'c2', name: 'Delhi Buyer', state: 'Delhi' };
    const bills = [
      pakka(1, '2026-12-01T10:00:00Z'),
      pakka(2, '2026-12-02T10:00:00Z', { id: 'EB-2', customerId: 'c2', customerName: 'Delhi Buyer' }),
    ];
    const rows = buildGstRegister(bills, [lakshman, delhi], settings);
    expect(rows[0].cgstPaise + rows[0].sgstPaise).toBe(1525);
    expect(rows[0].igstPaise).toBe(0);
    expect(rows[1].igstPaise).toBe(1525);
    expect(gstTotals(rows).taxPaise).toBe(3050);
  });
});

describe('CSV parse (Bizi interop)', () => {
  it('parses quoted CSV with BOM', () => {
    const rows = parseCsv('\uFEFFनाम,रकम\n"Sharma, R",100\n"say ""hi""",2');
    expect(rows[0]).toEqual(['नाम', 'रकम']);
    expect(rows[1][0]).toBe('Sharma, R');
    expect(rows[2][0]).toBe('say "hi"');
  });

  it('party opening: customer Dr = receivable, supplier Cr = we owe', () => {
    const csv = 'Party Name,Phone,Balance,Dr/Cr,Type,State,GSTIN,Credit Days\nLakshman Garhwala,9812345678,5000,Dr,Customer,Rajasthan,08ABCDE1234F1Z5,30\nAnchor Distributor,9000000002,20000,Cr,Supplier,Rajasthan,,15';
    const r = parseOpeningCsv(csv, [], [], []);
    expect(r.customers[0]?.openingPaise).toBe(500000);
    expect(r.customers[0]?.creditDays).toBe(30);
    expect(r.suppliers[0]?.openingPaise).toBe(2000000);
    expect(r.suppliers[0]?.name).toContain('Anchor');
  });

  it('regression: ₹0 opening row for a new party creates no ghost customer; a known party keeps its opening', () => {
    const csv = 'Party Name,Phone,Balance,Dr/Cr,Type\nLakshman Nagarwala,9812345678,0,Dr,Customer\nKnown Party,9812345679,0,Dr,Customer';
    const known = { ...lakshman, id: 'c-known', name: 'Known Party', phone: '9812345679', openingPaise: 70000 };
    const r = parseOpeningCsv(csv, [known], [], []);
    expect(r.customers.map((c) => c.name)).toEqual(['Known Party']);
    expect(r.customers[0].openingPaise).toBe(70000); // preserved, not zeroed
    expect(r.skipped).toEqual([{ row: 2, reason: 'बाकी ₹0 है — खाता नहीं बनाया।' }]);
  });

  it('stock opening CSV maps to item opening qty', () => {
    const r = parseOpeningCsv('Item,Qty\nAnchor Switch 16A,25', [], [], [sw]);
    expect(r.stockUpdates).toEqual([{ itemId: 'sw1', openingStockQty: 25 }]);
  });

  it('export pack contains party, sales register and ageing rows', () => {
    const bills = [pakka(1, '2026-11-01T10:00:00Z')];
    const pl = partyLedgerCsv([lakshman], [], bills, [], [], [], [], settings);
    expect(pl).toContain('Lakshman Garhwala');
    expect(salesRegisterCsv(bills, [lakshman], settings)).toContain('84.75'); // taxable 8475 paise
    expect(ageingCsv([lakshman], bills, [], [], settings, NOW)).toContain('Lakshman Garhwala');
  });
});

describe('chat new intents', () => {
  const data: ChatData = {
    customers: [lakshman], items: [sw],
    bills: [pakka(1, '2026-12-27T09:00:00Z', { lines: [line(2)], totalPaise: 20000 })],
    payments: [{ id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'cash', source: 'manual', createdAt: '', updatedAt: '' }],
    suppliers: [{ id: 's1', name: 'Anchor Distributor', phone: '9', aliases: [], createdAt: '', updatedAt: '' }],
    purchases: [{ id: 'pur1', supplierId: 's1', date: '2026-12-20T10:00:00Z', lines: [line(10, 8000)], totalPaise: 80000, createdAt: '', updatedAt: '' }],
    supplierPayments: [],
    returns: [], stockAdjustments: [], expenses: [],
  };

  it('supplier_dues answers total dena', () => {
    const a = answerQuery({ intent: 'supplier_dues', period: 'all' }, data, settings, NOW);
    expect(a.amountPaise).toBe(80000);
    expect(a.headline).toContain('सप्लायर');
  });

  it('stock answers derived qty (opening 10 − sale 2 = 8)', () => {
    const a = answerQuery({ intent: 'stock', period: 'all', brand: 'Anchor' }, data, settings, NOW);
    expect(a.headline).toContain('8');
  });

  it('day_book and gst_collected answer', () => {
    const d = answerQuery({ intent: 'day_book', period: 'today' }, data, settings, NOW);
    expect(d.headline).toContain('वसूली');
    const g = answerQuery({ intent: 'gst_collected', period: 'this_month' }, data, settings, NOW);
    expect(g.amountPaise).toBe(1525);
  });

  it('offline parser detects supplier/stock/ageing intents', () => {
    expect(parseChatTextOffline('supplier ko kitna dena hai?', [], []).query?.intent).toBe('supplier_dues');
    expect(parseChatTextOffline('Anchor switch ka stock kitna bacha hai?', [], []).query?.intent).toBe('stock');
    expect(parseChatTextOffline('60 din se purani udhari kitni hai?', [], []).query?.intent).toBe('ageing');
  });
});
