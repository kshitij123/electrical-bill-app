// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatPanel from '../src/components/ChatPanel';
import { _resetChatProxyDownForTests } from '../src/voice/chatClient';
import { defaultSettings, type Bill, type Customer, type Item, type Payment } from '../src/core/types';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); _resetChatProxyDownForTests(); });

const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 20 };
const bill: Bill = {
  id: 'EB-1', number: 1, createdAt: '2026-12-27T09:00:00Z', savedAt: '2026-12-27T09:00:00Z', kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 2 }],
  totalPaise: 20000, discountPaise: 0,
};
const payment: Payment = { id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'cash', source: 'manual', createdAt: '2026-12-27T10:00:00Z', updatedAt: '2026-12-27T10:00:00Z' };

function renderPanel() {
  return render(
    <ChatPanel bills={[bill]} payments={[payment]} customers={[lakshman]} items={[sw]} settings={defaultSettings}
      onClose={vi.fn()} onViewBills={vi.fn()} onPaymentConfirmed={vi.fn()} onTakePayment={vi.fn()} notify={vi.fn()} />,
  );
}
const ask = (q: string) => {
  fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: q } });
  fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
};

describe('AI agent LLM reply', () => {
  it('sends question + tool facts to /api/agent/answer and shows the LLM text bubble (no card/table)', async () => {
    const seen: { url: string; body: any }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ answer: 'आज आपकी बिक्री ₹200 रही — बिल #1 में Anchor के 2 Switch बिके।' }), { status: 200 });
    }));
    renderPanel();
    ask('आज कितने की बिक्री हुई?');
    await waitFor(() => expect(screen.getByText(/बिल #1 में Anchor के 2 Switch बिके/)).toBeTruthy());
    // LLM hit with complete facts
    const call = seen.find((s) => s.url.includes('/api/agent/answer'));
    expect(call).toBeTruthy();
    expect(call!.body.question).toContain('बिक्री');
    expect(call!.body.facts.specificAnswer.totalRs).toBe(200);
    expect(call!.body.facts.shopSummary.salesRs.today).toBe(200);
    expect(call!.body.facts.shopSummary.totalOutstandingRs).toBe(150);
    // plain text bubble, not the old dashboard card
    expect(document.querySelector('.chat-answer')).toBeNull();
    expect(document.querySelector('table')).toBeNull();
  });

  it('proxy unavailable -> deterministic fallback text with the right amount (still a text bubble)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no proxy'))));
    renderPanel();
    ask('आज कितने की बिक्री हुई?');
    await waitFor(() => expect(document.body.textContent).toContain('₹200.00'));
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelector('.chat-answer')).toBeNull();
  });
});
