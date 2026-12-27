import { describe, expect, it } from 'vitest';
import { buildShopFacts, factForAnswer, fallbackAnswerText } from '../src/core/agentFacts';
import { answerQuery, type ChatData } from '../src/core/chat';
import { defaultSettings, type Bill, type Customer, type Item, type Payment } from '../src/core/types';

const NOW = new Date('2026-12-27T12:00:00+05:30');
const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 20, lowStockQty: 5 };
const line = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 2 };
const bill: Bill = { id: 'EB-1', number: 1, createdAt: '2026-12-27T09:00:00Z', savedAt: '2026-12-27T09:00:00Z', kind: 'pakka', customerId: 'c1', customerName: 'Lakshman Garhwala', lines: [line], totalPaise: 20000, discountPaise: 0 };
const kaccha: Bill = { ...bill, id: 'EB-5', number: 5, kind: 'kaccha', warehouseState: 'sent', totalPaise: 0 };
const payment: Payment = { id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'cash', source: 'manual', createdAt: '2026-12-27T10:00:00Z', updatedAt: '2026-12-27T10:00:00Z' };
const data: ChatData = { bills: [bill, kaccha], payments: [payment], customers: [lakshman], items: [sw] };

describe('agent tool facts (LLM fact-pack)', () => {
  it('computes the complete shop summary in rupees from all data', () => {
    const f = buildShopFacts(data, defaultSettings, NOW);
    expect(f.salesRs.today).toBe(200);
    expect(f.collectionsRs.today).toBe(50);
    expect(f.totalOutstandingRs).toBe(150);
    expect(f.pendingKacchaBills).toEqual([5]);
    expect(f.cashTodayRs.collectionsIn).toBe(50);
    expect(f.billsToday.count).toBe(2);
    expect(f.lastBill?.number).toBe(1);
  });

  it('specific-answer fact carries intent, total and breakdown for the LLM', () => {
    const a = answerQuery({ intent: 'sales', period: 'today' }, data, defaultSettings, NOW);
    const f = factForAnswer(a);
    expect(f.questionIntent).toBe('sales');
    expect(f.totalRs).toBe(200);
    expect(f.billNumbers).toEqual([1]);
  });

  it('fallback text is plain sentences with the amount — no table/card markup', () => {
    const a = answerQuery({ intent: 'sales', period: 'today' }, data, defaultSettings, NOW);
    const text = fallbackAnswerText(a, 'hi');
    expect(text).toContain('₹200.00');
    expect(text).not.toContain('|');
    expect(text).not.toContain('#'.repeat(2));
    const enAnswer = answerQuery({ intent: 'sales', period: 'today' }, data, defaultSettings, NOW, 'en');
    expect(fallbackAnswerText(enAnswer, 'en')).toContain('Total sales');
  });
});
