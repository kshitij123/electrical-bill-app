import { describe, expect, it } from 'vitest';
import { answerQuery, type ChatData } from '../src/core/chat';
import { parseChatTextOffline, extractBillNumber } from '../src/core/chatParse';
import { AGENT_QUESTIONS } from '../src/core/agent';
import { defaultSettings, type Bill, type Customer, type Expense, type Item, type Payment, type Purchase, type SalesReturn, type Supplier, type SupplierPayment } from '../src/core/types';

const NOW = new Date('2026-12-27T12:00:00+05:30');
const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const ramesh: Customer = { id: 'c2', name: 'Ramesh Kumar', phone: '9000000001', aliases: [], createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 20, lowStockQty: 5 };
const bulb: Item = { id: 'b1', name: 'Bulb LED', brand: 'Philips', category: 'Bulb', model: '9W', aliases: [], pricePaise: 5000, unit: 'pc', active: true, openingStockQty: 10 };
const dead: Item = { id: 'd1', name: 'Old Holder', brand: 'Anchor', category: 'Holder', model: '', aliases: [], pricePaise: 3000, unit: 'pc', active: true, openingStockQty: 7 };
const supp: Supplier = { id: 's1', name: 'Anchor Distributor', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

const line = (over: Partial<Bill['lines'][number]> = {}) => ({ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 1, ...over });
const pakka = (number: number, date: string, over: Partial<Bill> = {}): Bill => ({
  id: `EB-${number}`, number, createdAt: date, savedAt: date, kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala', lines: [line()], totalPaise: 10000, discountPaise: 0, ...over,
});
const pay = (id: string, customerId: string, amountPaise: number, date: string): Payment => ({ id, customerId, amountPaise, date, method: 'cash', source: 'manual', createdAt: date, updatedAt: date });
const purchase: Purchase = { id: 'pur1', supplierId: 's1', supplierName: 'Anchor Distributor', date: '2026-12-20T10:00:00Z', billRef: 'INV-1', lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 8000, qty: 5 }], totalPaise: 40000, createdAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-20T10:00:00Z' };
const suppPay: SupplierPayment = { id: 'sp1', supplierId: 's1', amountPaise: 15000, date: '2026-12-21T10:00:00Z', method: 'bank', source: 'manual', createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z' };
const expense: Expense = { id: 'e1', date: '2026-12-27T09:00:00Z', amountPaise: 1000, note: 'chai pani', createdAt: '2026-12-27T09:00:00Z' };
const ret: SalesReturn = { id: 'r1', customerId: 'c1', billNumber: 1, date: '2026-12-26T10:00:00Z', lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 1 }], amountPaise: 10000, note: 'kharab', createdAt: '2026-12-26T10:00:00Z' };

const data: ChatData = {
  customers: [lakshman, ramesh], items: [sw, bulb, dead], suppliers: [supp], purchases: [purchase], supplierPayments: [suppPay], expenses: [expense], returns: [ret],
  bills: [
    pakka(1, '2026-12-27T09:00:00Z', { lines: [line({ qty: 2 })], totalPaise: 20000 }), // today Lakshman ₹200
    pakka(2, '2026-12-10T09:00:00Z', { customerId: 'c2', customerName: 'Ramesh Kumar', lines: [line({ itemId: 'b1', name: 'Bulb LED', brand: 'Philips', model: '9W', category: 'Bulb', qty: 1, ratePaise: 5000 })], totalPaise: 5000 }),
    pakka(3, '2026-12-26T09:00:00Z', { totalPaise: 10000 }), // yesterday Lakshman
    pakka(4, '2026-11-05T09:00:00Z', { totalPaise: 10000 }), // last month
    { ...pakka(5, '2026-12-27T08:00:00Z'), id: 'EB-5', kind: 'kaccha', warehouseState: 'sent', totalPaise: 0 }, // pending kaccha, today
    { ...pakka(6, '2026-12-20T08:00:00Z'), id: 'EB-6', kind: 'kaccha', warehouseState: 'returned', servantReturnedAt: '2026-12-20T12:00:00Z', totalPaise: 0 }, // pending pakka
  ],
  payments: [
    pay('p1', 'c1', 10000, '2026-12-27T10:00:00Z'), // today ₹100 Lakshman
    pay('p2', 'c2', 5000, '2026-12-15T10:00:00Z'), // Ramesh paid his ₹50 bill this month
  ],
};

const ask = (text: string, ctx?: Parameters<typeof parseChatTextOffline>[3]) => {
  const parsed = parseChatTextOffline(text, data.customers, data.items, ctx);
  expect(parsed.recognized, `not recognized: ${text}`).toBe(true);
  expect(parsed.query, `no query: ${text}`).toBeTruthy();
  return answerQuery(parsed.query!, data, defaultSettings, NOW);
};

describe('AI agent: 30 obvious shopkeeper questions', () => {
  it('catalog has at least 30 questions, bilingual, unique ids', () => {
    expect(AGENT_QUESTIONS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(AGENT_QUESTIONS.map((q) => q.id)).size).toBe(AGENT_QUESTIONS.length);
    for (const q of AGENT_QUESTIONS) { expect(q.hi.length).toBeGreaterThan(3); expect(q.en.length).toBeGreaterThan(3); }
  });

  it('every catalog question (Hindi) is recognized by the local agent', () => {
    for (const q of AGENT_QUESTIONS) {
      const r = parseChatTextOffline(q.hi, data.customers, data.items);
      expect(r.recognized, `unrecognized catalog question: ${q.hi}`).toBe(true);
    }
  });

  it('summary / sales today, yesterday, month, last month + compare', () => {
    expect(ask('आज दुकान का summary बताओ').amountPaise).toBe(20000);
    expect(ask('आज कितने की बिक्री हुई?').amountPaise).toBe(20000);
    expect(ask('कल कितने की बिक्री हुई?').amountPaise).toBe(10000);
    expect(ask('इस महीने कितने की बिक्री हुई?').amountPaise).toBe(35000); // 200+50+100
    expect(ask('पिछले महीने कितने की बिक्री हुई?').amountPaise).toBe(10000);
    const cmp = ask('इस महीने की बिक्री पिछले महीने से तुलना करो');
    expect(cmp.breakdown.map((r) => r.amountPaise)).toEqual([35000, 10000, 25000]);
    expect(cmp.headline).toContain('ज़्यादा');
  });

  it('top items + brand + category sales', () => {
    const top = ask('इस महीने सबसे ज़्यादा क्या बिका?');
    expect(top.breakdown[0].label).toContain('Switch 16A');
    expect(ask('इस महीने Anchor की बिक्री कितनी हुई?').amountPaise).toBeGreaterThan(0);
    expect(ask('इस महीने Switch की बिक्री कितनी हुई?').amountPaise).toBe(30000); // 2+1 switches @100 this month (Nov bill excluded)
  });

  it('collections today/month, who paid today', () => {
    expect(ask('आज कितनी वसूली हुई?').amountPaise).toBe(10000);
    expect(ask('इस महीने कितनी वसूली हुई?').amountPaise).toBe(15000);
    const who = ask('आज किसने पेमेंट दिया?');
    expect(who.breakdown[0].label).toContain('Lakshman');
  });

  it('khata: total outstanding, biggest due, ageing, clear, advance', () => {
    const total = ask('कुल बाकी उधारी कितनी है?');
    // Lakshman: bought 200+100+100=400 +nov100? bills 1,3,4 =40000, paid 10000, return credit 10000 => due 20000. Ramesh 5000-5000=0.
    expect(total.amountPaise).toBe(20000);
    const big = ask('किस ग्राहक पर सबसे ज़्यादा उधारी है?');
    expect(big.breakdown[0].label).toBe('Lakshman Garhwala');
    expect(ask('60 दिन से पुरानी उधारी कितनी है?').headline).toContain('कुल उधारी');
    const clear = ask('किन ग्राहकों का खाता साफ है?');
    expect(clear.breakdown.map((r) => r.label)).toContain('Ramesh Kumar');
    expect(ask('किसके पास हमारा एडवांस जमा है?').headline).toBeTruthy();
  });

  it('customer questions: balance, last payment, sales to him; unknown customer is honest', () => {
    const bal = ask('Lakshman Garhwala का बाकी कितना है?');
    expect(bal.duePaise).toBe(20000);
    const last = ask('Lakshman Garhwala ने आखिरी पेमेंट कब दी?');
    expect(last.amountPaise).toBe(10000);
    expect(last.headline).toContain('2026-12-27');
    expect(ask('इस महीने Lakshman Garhwala को कितना becha?').amountPaise).toBe(30000);
    const unknown = parseChatTextOffline('Zzzunknown का बाकी कितना है?', data.customers, data.items);
    // either unresolved-name guard or no-customer headline — never a made-up sales total
    if (unknown.query) {
      const a = answerQuery(unknown.query, data, defaultSettings, NOW);
      expect(a.amountPaise).toBe(0);
    }
  });

  it('warehouse: pending kaccha, pending pakka, bills today, last bill, bill detail', () => {
    const pk = ask('गोदाम में कौन से कच्चे बिल फँसे हैं?');
    expect(pk.billNumbers).toEqual([5]);
    const pp = ask('सर्वेंट लौट आया लेकिन पक्का bill बनना बाकी है — कौन से?');
    expect(pp.billNumbers).toEqual([6]);
    expect(ask('आज कितने बिल बने?').billCount).toBe(2); // pakka #1 + kaccha #5 today
    const last = ask('सबसे आखिरी बिल कौन सा है?');
    expect(last.billNumbers).toEqual([1]);
    const det = ask('बिल 1 का detail बताओ');
    expect(det.amountPaise).toBe(20000);
    expect(det.breakdown[0].label).toContain('Switch 16A');
    expect(det.billNumbers).toEqual([1]);
    const missing = answerQuery({ intent: 'bill_detail', period: 'all', billNumber: 9999 }, data, defaultSettings, NOW);
    expect(missing.headline).toContain('नहीं मिला');
  });

  it('stock: item stock, low, out, dead', () => {
    const s = ask('Anchor Switch 16A का स्टॉक कितना है?');
    expect(s.headline).toContain('Switch 16A');
    expect(ask('कम स्टॉक वाला सामान कौन सा है?').headline).toContain('कम स्टॉक');
    expect(ask('स्टॉक खत्म कौन सा सामान है?').headline).toContain('खत्म');
    const deadA = ask('कभी नहीं बिका लेकिन स्टॉक में पड़ा सामान बताओ');
    expect(deadA.breakdown.map((r) => r.label).join(' ')).toContain('Old Holder');
  });

  it('supplier / purchases / expenses / day book / GST / returns', () => {
    expect(ask('सप्लायरों को कुल कितना देना है?').amountPaise).toBe(25000); // 40000 bought - 15000 paid
    expect(ask('इस महीने कितनी खरीद हुई?').amountPaise).toBe(40000);
    expect(ask('आज कितना खर्च / निकासी हुई?').amountPaise).toBe(1000);
    expect(ask('आज कैश कितना है? गल्ला बताओ').headline).toContain('कैश');
    expect(ask('इस महीने कितना GST जमा हुआ?').headline).toContain('GST');
    expect(ask('इस महीने कितनी वापसी हुई?').amountPaise).toBe(10000);
  });

  it('English questions work too (top switcher = English)', () => {
    expect(ask('How much was sold today?').amountPaise).toBe(20000);
    expect(ask('How much was collected today?').amountPaise).toBe(10000);
    expect(ask('Which customer owes the most?').breakdown[0].label).toBe('Lakshman Garhwala');
    expect(ask('Which items are low on stock?').headline).toBeTruthy();
  });

  it('follow-up: “uska baki?” reuses the previous customer from context', () => {
    const first = parseChatTextOffline('Lakshman Garhwala का बाकी कितना है?', data.customers, data.items);
    const ctx = { customerId: first.query?.customerId, period: first.query?.period };
    const follow = ask('uska baki kitna hai?', ctx);
    expect(follow.customer?.id).toBe('c1');
    expect(follow.duePaise).toBe(20000);
  });

  it('garbage question is NOT recognized (agent says so instead of inventing sales)', () => {
    const r = parseChatTextOffline('aaj mausam kaisa hai?', data.customers, data.items);
    expect(r.recognized).toBe(false);
  });

  it('extracts bill numbers in EB / bill / # forms', () => {
    expect(extractBillNumber('EB1042 ka bill')).toBe(1042);
    expect(extractBillNumber('bill 42 batao')).toBe(42);
    expect(extractBillNumber('#7')).toBe(7);
    expect(extractBillNumber('koi number nahi')).toBeUndefined();
  });

  it('payment sentence still proposes a payment, not an answer', () => {
    const r = parseChatTextOffline('Ramesh Kumar ne paanch hazaar cash diye', data.customers, data.items);
    expect(r.payment?.amountPaise).toBe(500000);
    expect(r.query).toBeUndefined();
  });

  it("shopkeeper's own English questions (asked verbatim)", () => {
    // total value of items sold yesterday (bill #3, ₹100; collections from it were settled by FIFO pool but the sale value counts)
    expect(ask('what is the total value of items has sold yesterday?').amountPaise).toBe(10000);
    expect(ask('How much is the total value of items has sold yesterday?').amountPaise).toBe(10000);
    // sold TODAY to Lakshman → customer_sales today = bill #1 ₹200
    const toCust = ask('What is the total value of items has sold to Lakshman Garhwala today?');
    expect(toCust.amountPaise).toBe(20000);
    expect(toCust.customer?.id).toBe('c1');
    // Anchor brand items sold today = bill #1 switches ₹200 (line sum)
    const anchor = ask('How much anchors, anchor items, anchor brand items has sold today?');
    expect(anchor.amountPaise).toBe(20000);
    expect(anchor.query.brand).toBe('Anchor');
  });

  it('amount to collect from customers in total this month = remaining on this-month bills', () => {
    const a = ask('How much is the amount I need to collect from different sellers in total this month?');
    expect(a.query.intent).toBe('collectable_period');
    // Dec bills remaining after FIFO payments+returns: Lakshman #1 ₹20000 (pool settled Nov+Dec26 bills), Ramesh #2 settled ₹0 → ₹200 total
    expect(a.amountPaise).toBe(20000);
    expect(a.breakdown[0].label).toBe('Lakshman Garhwala');
    expect(a.billNumbers).toContain(1);
  });

  it('Hindi-spelled customer name matches roman master (लक्ष्मिनगढ़ वाला)', () => {
    const hindiCust: Customer = { id: 'c9', name: 'Lakshmangarh wala', phone: '9818640983', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    const r = parseChatTextOffline('What is the total value of items has sold to लक्ष्मिनगढ़ वाला today?', [hindiCust], data.items);
    expect(r.query?.customerId).toBe('c9');
    expect(r.query?.customerName).toBeUndefined();
  });
});
