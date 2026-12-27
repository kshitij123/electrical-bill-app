// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatPanel from '../src/components/ChatPanel';
import { AGENT_QUESTIONS } from '../src/core/agent';
import { defaultSettings, type Bill, type Customer, type Item, type Payment } from '../src/core/types';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 20 };
const bill: Bill = {
  id: 'EB-1', number: 1, createdAt: '2026-12-27T09:00:00Z', savedAt: '2026-12-27T09:00:00Z', kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 2 }],
  totalPaise: 20000, discountPaise: 0,
};
const payment: Payment = { id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'cash', source: 'manual', createdAt: '2026-12-27T10:00:00Z', updatedAt: '2026-12-27T10:00:00Z' };

const renderPanel = () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no proxy'))));
  return render(
    <ChatPanel bills={[bill]} payments={[payment]} customers={[lakshman]} items={[sw]} settings={defaultSettings}
      onClose={vi.fn()} onViewBills={vi.fn()} onPaymentConfirmed={vi.fn()} onTakePayment={vi.fn()} notify={vi.fn()} />,
  );
};

describe('Ask AI agent panel', () => {
  it('opens as a right-side chatbot: greeting only, NO preset question chips (shopkeeper types his own)', () => {
    renderPanel();
    expect(screen.getByText(/दुकान AI सहायक/)).toBeTruthy();
    expect(screen.getByText(/कुछ भी पूछें — नीचे लिखकर या बोलकर सवाल भेजें/)).toBeTruthy();
    // no tappable catalog questions anymore
    expect(screen.queryByRole('button', { name: /आज कितने की बिक्री हुई/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'आम सवाल' })).toBeNull();
    expect(AGENT_QUESTIONS.length).toBeGreaterThanOrEqual(30); // supported-question catalog stays as parser coverage, not UI clutter
  });

  it("answers the shopkeeper's typed English questions in chat bubbles", async () => {
    renderPanel();
    const askTyped = async (q: string) => {
      fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: q } });
      fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
    };
    await askTyped('How much is the amount I need to collect from different sellers in total this month?');
    await waitFor(() => expect(document.body.textContent).toContain('वसूलना बाकी'));
    expect(document.body.textContent).toContain('₹150.00'); // this bill is today: 200 − 50 paid
    await askTyped('How much anchor brand items has sold today?');
    await waitFor(() => expect(document.body.textContent).toContain('Anchor'));
    expect(document.body.textContent).toContain('₹200.00');
  });

  it('typed question + follow-up “uska baki?” keeps the customer context', async () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: 'Lakshman Garhwala का बाकी कितना है?' } });
    fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
    await waitFor(() => expect(document.body.textContent).toContain('₹150.00'));
    fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: 'uska baki kitna hai?' } });
    fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
    await waitFor(() => expect(screen.getAllByText(/Lakshman Garhwala/).length).toBeGreaterThan(1));
    expect(document.body.textContent).toContain('₹150.00');
  });

  it('unknown question gets an honest “did not understand” agent reply, not invented sales', async () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: 'aaj mausam kaisa hai?' } });
    fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
    await waitFor(() => expect(screen.getByText(/समझ नहीं पाया/)).toBeTruthy());
  });
});
