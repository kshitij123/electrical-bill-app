import { describe, expect, it } from 'vitest';
import { answerQuery, type ChatData } from '../src/core/chat';
import { parseChatTextOffline, parseAmountPaise, validateChatParse } from '../src/core/chatParse';
import { deriveCustomers, findOrCreateCustomer, suggestCustomers } from '../src/core/customers';
import { computeLedger, shopTotals, billAmountPaise } from '../src/core/ledger';
import { defaultSettings, type Bill, type Customer, type Item, type Payment } from '../src/core/types';

const NOW = new Date('2026-12-27T12:00:00+05:30');
const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const ramesh: Customer = { id: 'c2', name: 'Ramesh Kumar', phone: '9000000001', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true };

const line = (over: Partial<Bill['lines'][number]> = {}) => ({ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 1, ...over });
const pakka = (number: number, date: string, over: Partial<Bill> = {}): Bill => ({
  id: `EB-${number}`, number, createdAt: date, savedAt: date, kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala', customerPhone: '9812345678',
  lines: [line()], totalPaise: 10000, discountPaise: 0, ...over,
});
const pay = (id: string, amountPaise: number, date: string, over: Partial<Payment> = {}): Payment => ({
  id, customerId: 'c1', amountPaise, date, method: 'cash', source: 'manual',
  createdAt: date, updatedAt: date, ...over,
});

describe('customers', () => {
  it('derives customers from history and dedupes by phone, keeping bill customerId', () => {
    const bills = [pakka(1, '2026-12-01T10:00:00Z', { customerId: undefined }), pakka(2, '2026-12-02T10:00:00Z', { customerName: 'Lakshman' })];
    const derived = deriveCustomers(bills);
    expect(derived).toHaveLength(1);
    expect(derived[0].phone).toBe('9812345678');
  });

  it('suggests fuzzy spelling variants, creates only when absent', () => {
    expect(suggestCustomers([lakshman], 'Laxman Garhwala')[0]?.id).toBe('c1');
    const created = findOrCreateCustomer([], 'New Customer', '99999 00001');
    expect(created.customer?.phone).toBe('9999900001');
    const again = findOrCreateCustomer(created.customers, 'Different Name', '9999900001');
    expect(again.customer?.id).toBe(created.customer?.id);
    expect(again.customers).toHaveLength(1);
  });
});

describe('ledger', () => {
  it('counts only pakka bills as sales/dues (kaccha excluded, legacy counted)', () => {
    const kaccha = pakka(3, '2026-12-10T10:00:00Z', { id: 'EB-3-k', kind: 'kaccha', warehouseState: 'sent' });
    const legacy: Bill = { ...pakka(4, '2026-12-11T10:00:00Z'), id: 'EB-4', kind: undefined };
    const l = computeLedger(lakshman, [pakka(1, '2026-12-01T10:00:00Z'), kaccha, legacy], [], defaultSettings);
    expect(l.bills.map((b) => b.number)).toEqual([1, 4]);
    expect(l.totalBoughtPaise).toBe(20000);
    expect(l.duePaise).toBe(20000);
  });

  it('allocates FIFO across oldest bills, then advance on overpayment', () => {
    const bills = [pakka(1, '2026-12-01T10:00:00Z'), pakka(2, '2026-12-05T10:00:00Z')];
    const l = computeLedger(lakshman, bills, [pay('p1', 15000, '2026-12-06T10:00:00Z')], defaultSettings);
    expect(l.allocations[0].remainingPaise).toBe(0);
    expect(l.allocations[1].remainingPaise).toBe(5000);
    expect(l.duePaise).toBe(5000);

    const over = computeLedger(lakshman, bills, [pay('p2', 25000, '2026-12-06T10:00:00Z')], defaultSettings);
    expect(over.duePaise).toBe(0);
    expect(over.advancePaise).toBe(5000);
  });

  it('bill-linked payment settles that bill first', () => {
    const bills = [pakka(1, '2026-12-01T10:00:00Z'), pakka(2, '2026-12-05T10:00:00Z')];
    const l = computeLedger(lakshman, bills, [pay('p1', 10000, '2026-12-06T10:00:00Z', { billId: 'EB-2' })], defaultSettings);
    expect(l.allocations.find((a) => a.bill.number === 2)?.remainingPaise).toBe(0);
    expect(l.allocations.find((a) => a.bill.number === 1)?.remainingPaise).toBe(10000);
  });

  it('uses snapshot totalPaise, not recomputed tax, for historical bills', () => {
    const b = pakka(1, '2026-12-01T10:00:00Z', { totalPaise: 11800 });
    expect(billAmountPaise(b, { ...defaultSettings, taxPercent: 28 })).toBe(11800);
  });

  it('shop totals: today/month sales and collections', () => {
    const bills = [pakka(1, '2026-12-27T09:00:00Z'), pakka(2, '2026-12-01T09:00:00Z')];
    const payments = [pay('p1', 5000, '2026-12-27T10:00:00Z')];
    const t = shopTotals(bills, payments, [lakshman, ramesh], defaultSettings, NOW);
    expect(t.salesTodayPaise).toBe(10000);
    expect(t.salesThisMonthPaise).toBe(20000);
    expect(t.collectionsTodayPaise).toBe(5000);
    expect(t.totalOutstandingPaise).toBe(15000);
  });
});

describe('chat engine', () => {
  const data: ChatData = {
    customers: [lakshman, ramesh], items: [sw],
    bills: [
      pakka(1, '2026-12-27T09:00:00Z', { lines: [line({ qty: 2 })], totalPaise: 20000 }),
      pakka(2, '2026-12-10T09:00:00Z'), // Anchor switch qty1, same customer
      pakka(3, '2026-12-27T08:00:00Z', { id: 'EB-3', customerId: 'c2', customerName: 'Ramesh Kumar', lines: [line({ itemId: 'tl1', name: 'Bulb', brand: 'Philips', category: 'Bulb', qty: 1, ratePaise: 5000 })], totalPaise: 5000 }),
      pakka(4, '2026-11-05T09:00:00Z'), // last month, Anchor
    ],
    payments: [pay('p1', 10000, '2026-12-27T10:00:00Z')],
  };

  it('brand + customer + this-month: qty and value to Lakshman for Anchor', () => {
    const a = answerQuery({ intent: 'customer_sales', period: 'this_month', brand: 'Anchor', customerId: 'c1' }, data, defaultSettings, NOW);
    expect(a.qty).toBe(3);
    expect(a.amountPaise).toBe(30000);
    expect(a.billNumbers).toEqual([2, 1]);
    expect(a.headline).toContain('Lakshman Garhwala');
  });

  it('today sales excludes other days', () => {
    const a = answerQuery({ intent: 'sales', period: 'today' }, data, defaultSettings, NOW);
    expect(a.amountPaise).toBe(25000);
    expect(a.billCount).toBe(2);
  });

  it('customer balance across all time', () => {
    const a = answerQuery({ intent: 'customer_balance', period: 'all', customerName: 'Lakshman Garhwala' }, data, defaultSettings, NOW);
    expect(a.customer?.id).toBe('c1');
    expect(a.duePaise).toBe(30000); // 40000 bought - 10000 paid
    expect(a.paidPaise).toBe(10000);
  });

  it('ambiguous customer name returns candidates instead of guessing', () => {
    const d2: ChatData = { ...data, customers: [lakshman, { ...lakshman, id: 'c9', name: 'Lakshman Kumar', phone: '1' }] };
    const a = answerQuery({ intent: 'customer_balance', period: 'all', customerName: 'Lakshman' }, d2, defaultSettings, NOW);
    expect(a.candidates.length).toBeGreaterThan(1);
  });

  it('collections intent sums payments in period', () => {
    const a = answerQuery({ intent: 'collections', period: 'today' }, data, defaultSettings, NOW);
    expect(a.amountPaise).toBe(10000);
  });
});

describe('chat parse (offline + validation)', () => {
  it('parses amount words and digits', () => {
    expect(parseAmountPaise('paanch hazaar cash diye')).toBe(500000);
    expect(parseAmountPaise('₹5,000 diye')).toBe(500000);
    expect(parseAmountPaise('do hazaar paanch sau')).toBe(250000);
  });

  it('offline: brand + customer + this-month question', () => {
    const r = parseChatTextOffline('is mahine Lakshman Garhwala ko Anchor ka kitna becha?', [lakshman], [sw]);
    expect(r.query?.brand).toBe('Anchor');
    expect(r.query?.customerId).toBe('c1');
    expect(r.query?.period).toBe('this_month');
  });

  it('offline: payment sentence proposes payment, not a sale question', () => {
    const r = parseChatTextOffline('Lakshman Garhwala ne paanch hazaar cash diye', [lakshman], [sw]);
    expect(r.payment?.amountPaise).toBe(500000);
    expect(r.payment?.method).toBe('cash');
    expect(r.query).toBeUndefined();
  });

  it('validation drops unknown customer ids from LLM output', () => {
    const r = validateChatParse('aaj ki bikri?', { intent: 'sales', period: 'today', customerId: 'bogus', brand: 'Anchor' }, [lakshman]);
    expect(r.query?.customerId).toBeUndefined();
    expect(r.query?.brand).toBe('Anchor');
    const p = validateChatParse('paisa jama', { payment: { customerId: 'bogus', amountPaise: -5, method: 'cash' } }, [lakshman]);
    expect(p.payment).toBeUndefined();
  });
});
