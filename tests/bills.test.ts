import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteBillCascade, filterBills, newBillId, pruneOrphanedBillLinks, upsertBillInto } from '../src/core/bills';
import { computeLedger } from '../src/core/ledger';
import { computeStock } from '../src/core/stock';
import { buildReceipt } from '../src/core/print';
import { DEFAULT_SELLER_NAME, defaultSettings, emptyBill, type Bill } from '../src/core/types';
import { loadHistory, normalizeBill, upsertBill, validateBills } from '../src/data/storage';

const line = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', unit: 'pc', ratePaise: 14500, qty: 2 };

const v1Bill = {
  number: 1042,
  createdAt: '2026-12-27T10:00:00.000Z',
  lines: [line],
  discountPaise: 0,
};

function stubLocalStorage(throwing = false) {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (throwing) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
  });
  return map;
}

afterEach(() => vi.unstubAllGlobals());

describe('bill migration (v1 history)', () => {
  it('fills seller, blank customer, savedAt and a stable id', () => {
    const b = normalizeBill(v1Bill);
    expect(b).toMatchObject({
      number: 1042,
      sellerName: DEFAULT_SELLER_NAME,
      customerName: '',
      customerPhone: '',
      savedAt: '2026-12-27T10:00:00.000Z',
      status: 'saved',
    });
    expect(b?.id).toBe(newBillId(b as Bill));
    expect(b?.lines[0]).toMatchObject({ itemId: 'sw1', qty: 2 });
  });

  it('drops malformed rows and dedupes by id (newest first)', () => {
    const later = { ...v1Bill, number: 1043, createdAt: '2026-12-27T11:00:00.000Z' };
    const bills = validateBills([v1Bill, later, { nope: true }, v1Bill, 'junk']);
    expect(bills.map((b) => b.number)).toEqual([1043, 1042]);
    expect(validateBills('nope')).toEqual([]);
  });
});

describe('save idempotency + quota failure', () => {
  it('upsertBillInto replaces by id instead of duplicating (save, then print)', () => {
    const saved: Bill = { ...normalizeBill(v1Bill)!, customerName: 'Ramesh', status: 'saved' };
    const printed: Bill = { ...saved, status: 'printed' };
    const once = upsertBillInto([], saved);
    const twice = upsertBillInto(once, printed);
    expect(twice).toHaveLength(1);
    expect(twice[0].status).toBe('printed');
    expect(twice[0].customerName).toBe('Ramesh');
  });

  it('upsertBill reports quota failure and loadHistory reads back a good save', () => {
    const bill = normalizeBill(v1Bill)!;
    stubLocalStorage(true);
    const failed = upsertBill([], bill);
    expect(failed.ok).toBe(false);
    expect(failed.history).toHaveLength(1); // in-memory keeps the bill

    stubLocalStorage(false);
    const ok = upsertBill([], bill);
    expect(ok.ok).toBe(true);
    // Saving the same bill again (e.g. Save then Print) must not duplicate the record.
    const again = upsertBill(ok.history, { ...bill, status: 'printed' });
    expect(again.ok).toBe(true);
    const loaded = loadHistory();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].status).toBe('printed');
  });
});

describe('filterBills (common place search)', () => {
  const bills: Bill[] = [
    { ...normalizeBill(v1Bill)!, customerName: 'Ramesh Kumar', customerPhone: '9812345678' },
    { ...normalizeBill({ ...v1Bill, number: 1043, createdAt: '2026-12-26T10:00:00.000Z' })!, customerName: 'Suresh' },
  ];

  it('finds by number, prefix+number, customer and date', () => {
    expect(filterBills(bills, '1042').map((b) => b.number)).toEqual([1042]);
    expect(filterBills(bills, 'EB1043').map((b) => b.number)).toEqual([1043]);
    expect(filterBills(bills, 'ramesh').map((b) => b.number)).toEqual([1042]);
    expect(filterBills(bills, '2026-12-26').map((b) => b.number)).toEqual([1043]);
    expect(filterBills(bills, 'nobody')).toEqual([]);
    expect(filterBills(bills, '')).toHaveLength(2);
  });
});

describe('bill deletion cascade (regression: Bizi-style entries must not outlive their bill)', () => {
  const customer = { id: 'c1', name: 'Ramesh', phone: '9812345678', aliases: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
  const kaccha: Bill = {
    id: 'K1', number: 1042, createdAt: '2026-12-27T10:00:00.000Z', savedAt: '2026-12-27T10:00:00.000Z',
    kind: 'kaccha', warehouseState: 'completed', servantReturnedAt: '2026-12-27T10:30:00.000Z', pakkaBillId: 'P1',
    customerId: 'c1', customerName: 'Ramesh', lines: [line], discountPaise: 0,
  };
  const pakka: Bill = {
    ...kaccha, id: 'P1', kind: 'pakka', warehouseState: undefined, pakkaBillId: undefined,
    sourceBillId: 'K1', sourceBillNumber: 1042, totalPaise: 28900,
  };
  const otherPakka: Bill = { ...pakka, id: 'P2', number: 1043, sourceBillId: undefined, sourceBillNumber: undefined, pakkaBillId: undefined };
  const payment = (id: string, billId?: string) => ({
    id, customerId: 'c1', amountPaise: 10000, date: '2026-12-28T10:00:00.000Z', method: 'cash' as const,
    billId, source: 'manual' as const, createdAt: '2026-12-28T10:00:00.000Z', updatedAt: '2026-12-28T10:00:00.000Z',
  });
  const ret = (id: string, billId?: string, billNumber?: number) => ({
    id, customerId: 'c1', billId, billNumber, date: '2026-12-29T10:00:00.000Z',
    lines: [{ ...line, qty: 1 }], amountPaise: 14500, createdAt: '2026-12-29T10:00:00.000Z',
  });
  const data = () => ({
    bills: [pakka, kaccha, otherPakka],
    payments: [payment('pay-linked', 'P1'), payment('pay-free'), payment('pay-other', 'P2')],
    returns: [ret('ret-linked', 'P1', 1042), ret('ret-by-number', undefined, 1042), ret('ret-other', 'P2', 1043), ret('ret-unlinked')],
  });

  it('deleting the पक्का cleans its ledger/stock/GST fallout, unlinks (keeps) payments, deletes its वापसी, and frees the कच्चा', () => {
    const before = computeLedger(customer, data().bills, data().payments, defaultSettings, data().returns);
    expect(before.entries.filter((e) => e.kind === 'bill').map((e) => e.billNumber).sort()).toEqual([1042, 1043]);
    expect(before.totalReturnedPaise).toBe(58000);

    const res = deleteBillCascade(data(), 'P1');
    expect(res.deletedBillIds).toEqual(['P1']);
    expect(res.bills.map((b) => b.id)).toEqual(['K1', 'P2']);
    // कच्चा survives unlinked, back at the servant-returned gate (a fresh पक्का may be made)
    const k = res.bills.find((b) => b.id === 'K1')!;
    expect(k.pakkaBillId).toBeUndefined();
    expect(k.warehouseState).toBe('returned');
    expect(res.unlinkedBillIds).toEqual(['K1']);
    // linked payment kept + unlinked; others untouched
    expect(res.unlinkedPaymentIds).toEqual(['pay-linked']);
    expect(res.payments.find((p) => p.id === 'pay-linked')).toMatchObject({ amountPaise: 10000, billId: undefined });
    expect(res.payments.find((p) => p.id === 'pay-other')?.billId).toBe('P2');
    // its वापसी (by id AND legacy number-only) gone; other/unlinked वापसी kept
    expect(res.deletedReturnIds.sort()).toEqual(['ret-by-number', 'ret-linked']);
    expect(res.returns.map((r) => r.id).sort()).toEqual(['ret-other', 'ret-unlinked']);

    // Derived views agree: no bill entry, no return credit, stock-out reversed
    const after = computeLedger(customer, res.bills, res.payments, defaultSettings, res.returns);
    expect(after.entries.filter((e) => e.kind === 'bill').map((e) => e.billNumber)).toEqual([1043]);
    expect(after.entries.filter((e) => e.kind === 'return')).toHaveLength(2); // ret-other + ret-unlinked survive
    expect(after.totalReturnedPaise).toBe(29000);
    const stock = computeStock([{ id: 'sw1', name: 'Switch', brand: 'Anchor', category: 'Switch', model: '', aliases: [], pricePaise: 14500, unit: 'pc', active: true }], { bills: res.bills, purchases: [], returns: res.returns, adjustments: [] });
    expect(stock.get('sw1')?.movements.map((m) => m.label)).toEqual(['बिल #1043', 'वापसी (#1043)', 'वापसी']);
  });

  it('deleting the कच्चा cascades to its linked पक्का and everything tied to it', () => {
    const res = deleteBillCascade(data(), 'K1');
    expect(res.deletedBillIds.sort()).toEqual(['K1', 'P1']);
    expect(res.bills.map((b) => b.id)).toEqual(['P2']);
    expect(res.unlinkedPaymentIds).toEqual(['pay-linked']);
    expect(res.deletedReturnIds.sort()).toEqual(['ret-by-number', 'ret-linked']);
  });

  it('deleting an unknown id changes nothing', () => {
    const d = data();
    const res = deleteBillCascade(d, 'NOPE');
    expect(res.deletedBillIds).toEqual([]);
    expect(res.bills).toHaveLength(3);
    expect(res.payments).toHaveLength(3);
    expect(res.returns).toHaveLength(4);
  });

  it('pruneOrphanedBillLinks heals pre-cascade leftovers on load', () => {
    const staleKaccha: Bill = { ...kaccha, pakkaBillId: 'GONE', servantReturnedAt: undefined };
    const res = pruneOrphanedBillLinks({
      bills: [staleKaccha],
      payments: [payment('pay-stale', 'GONE'), payment('pay-ok')],
      returns: [ret('ret-stale', 'GONE'), ret('ret-number-only', undefined, 1099), ret('ret-unlinked')],
    });
    expect(res.bills[0].pakkaBillId).toBeUndefined();
    expect(res.bills[0].warehouseState).toBe('sent'); // never servant-confirmed → gate stays shut
    expect(res.unlinkedPaymentIds).toEqual(['pay-stale']);
    expect(res.deletedReturnIds.sort()).toEqual(['ret-number-only', 'ret-stale']);
    expect(res.returns.map((r) => r.id)).toEqual(['ret-unlinked']);
  });
});

describe('receipt party lines', () => {
  it('prints Billed to only when a customer was entered; seller is snapshotted', () => {
    const withCustomer: Bill = {
      ...emptyBill(7, '2026-12-27T10:00:00.000Z'),
      lines: [{ ...line }],
      customerName: 'Ramesh Kumar',
      customerPhone: '9812345678',
    };
    const r = buildReceipt(withCustomer, defaultSettings);
    expect(r.sellerLine).toBe(DEFAULT_SELLER_NAME);
    expect(r.shopName).toBe(DEFAULT_SELLER_NAME);
    expect(r.customerLine).toBe('ग्राहक: Ramesh Kumar · 9812345678');

    const noCustomer = buildReceipt({ ...withCustomer, customerName: '', customerPhone: '' }, defaultSettings);
    expect(noCustomer.customerLine).toBeUndefined();
  });
});
