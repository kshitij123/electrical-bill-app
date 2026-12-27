// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import KhataView from '../src/components/KhataView';
import PaymentEntry from '../src/components/PaymentEntry';
import PaymentConfirmPanel from '../src/components/PaymentConfirmPanel';
import ChatPanel from '../src/components/ChatPanel';
import { defaultSettings, type Bill, type Customer, type Item, type Payment } from '../src/core/types';
import { emptyCustomerIds, pruneEmptyCustomers } from '../src/core/customers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true };
const bill: Bill = {
  id: 'EB-1', number: 1, createdAt: '2026-12-27T09:00:00Z', savedAt: '2026-12-27T09:00:00Z', kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 2 }],
  totalPaise: 20000, discountPaise: 0,
};
const payment: Payment = {
  id: 'p1', customerId: 'c1', amountPaise: 5000, date: '2026-12-27T10:00:00Z', method: 'cash', source: 'manual',
  createdAt: '2026-12-27T10:00:00Z', updatedAt: '2026-12-27T10:00:00Z',
};

describe('KhataView', () => {
  it('shows due balance and opens the statement with running balance', () => {
    render(
      <KhataView bills={[bill]} payments={[payment]} customers={[lakshman]} settings={defaultSettings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    expect(screen.getByText(/कुल बाकी उधारी/)).toBeTruthy();
    expect(screen.getAllByText(/₹150\.00/).length).toBeGreaterThan(0); // due after ₹50 paid of ₹200
    fireEvent.click(screen.getByText(/Lakshman Garhwala/));
    expect(screen.getByText(/Lakshman Garhwala — हिसाब/)).toBeTruthy();
    expect(screen.getByText(/बिल #1/)).toBeTruthy();
  });

  it('regression: a customer with NO ledger entries (₹0/₹0 ghost) does not appear in khata', () => {
    const ghost: Customer = { id: 'c2', name: 'Ghost Nagarwala', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    render(
      <KhataView bills={[bill]} payments={[payment]} customers={[lakshman, ghost]} settings={defaultSettings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    expect(screen.queryByText(/Ghost Nagarwala/)).toBeNull();
    expect(screen.getByText(/Lakshman Garhwala/)).toBeTruthy();
  });

  it('regression: खाली ग्राहक हटाएँ option deletes ghost customers after confirm (and not when cancelled)', () => {
    const ghost: Customer = { id: 'c2', name: 'Ghost Nagarwala', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    const onDeleteCustomers = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <KhataView bills={[bill]} payments={[payment]} customers={[lakshman, ghost]} settings={defaultSettings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onDeleteCustomers={onDeleteCustomers} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    fireEvent.click(screen.getByText(/खाली ग्राहक हटाएँ/));
    expect(onDeleteCustomers).not.toHaveBeenCalled(); // cancelled confirm deletes nothing
    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByText(/खाली ग्राहक हटाएँ/));
    expect(onDeleteCustomers).toHaveBeenCalledWith(['c2']);
  });

  it('regression: customer with only a ₹0 bill (₹0/₹0 but an entry exists) is hidden AND the delete option appears', () => {
    const ghost: Customer = { id: 'c2', name: 'Lakshmangarh wala', phone: '9818640983', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    const zeroBill: Bill = { ...bill, id: 'EB-0', customerId: 'c2', customerName: 'Lakshmangarh wala', totalPaise: 0, lines: [{ ...bill.lines[0], ratePaise: 0 }] };
    const onDeleteCustomers = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <KhataView bills={[zeroBill]} payments={[]} customers={[ghost]} settings={defaultSettings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onDeleteCustomers={onDeleteCustomers} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    expect(screen.queryByText(/Lakshmangarh wala/)).toBeNull();
    fireEvent.click(screen.getByText(/खाली ग्राहक हटाएँ/));
    expect(onDeleteCustomers).toHaveBeenCalledWith(['c2']);
  });

  it('a fully settled customer (entries exist, due ₹0) still shows as साफ़ ✓', () => {
    const fullPayment: Payment = { ...payment, id: 'p2', amountPaise: 20000 };
    render(
      <KhataView bills={[bill]} payments={[fullPayment]} customers={[lakshman]} settings={defaultSettings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    expect(screen.getByText(/Lakshman Garhwala/)).toBeTruthy();
    expect(screen.getByText(/साफ़ ✓/)).toBeTruthy();
  });
});

describe('empty-customer pruning (old ₹0 data cleanup)', () => {
  const ghost: Customer = { id: 'c2', name: 'Ghost Nagarwala', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const kacchaOnly: Bill = { ...bill, id: 'EB-2', number: 2, kind: 'kaccha', customerId: 'c2', customerName: 'Ghost Nagarwala' };

  it('emptyCustomerIds flags ghosts and कच्चा-only masters, but not customers with bills/payments/opening', () => {
    expect(emptyCustomerIds([ghost], [], [], [])).toEqual(['c2']);
    expect(emptyCustomerIds([ghost], [kacchaOnly], [], [])).toEqual(['c2']); // कच्चा is not a sale
    expect(emptyCustomerIds([lakshman], [bill], [], [])).toEqual([]);
    expect(emptyCustomerIds([lakshman], [], [payment], [])).toEqual([]);
    expect(emptyCustomerIds([{ ...ghost, openingPaise: 500 }], [], [], [])).toEqual([]);
    // Regression (screenshot case): a ₹0-value पक्का bill still leaves an all-zero ledger
    const zeroBill: Bill = { ...bill, id: 'EB-0', customerId: 'c2', customerName: 'Ghost Nagarwala', totalPaise: 0, lines: [{ ...bill.lines[0], ratePaise: 0 }] };
    expect(emptyCustomerIds([ghost], [zeroBill], [], [])).toEqual(['c2']);
  });

  it('pruneEmptyCustomers drops only ghosts that no bill references (load-time safe cleanup)', () => {
    expect(pruneEmptyCustomers([ghost], [], [], [])).toEqual([]);
    expect(pruneEmptyCustomers([ghost], [kacchaOnly], [], []).map((c) => c.id)).toEqual(['c2']);
    expect(pruneEmptyCustomers([lakshman], [bill], [], []).map((c) => c.id)).toEqual(['c1']);
  });
});

describe('PaymentEntry', () => {
  it('saves paise amount with chosen method', () => {
    const onSave = vi.fn();
    render(<PaymentEntry customers={[lakshman]} dueByCustomerId={{ c1: 15000 }} onSave={onSave} notify={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('रकम रुपये में'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /UPI/ }));
    fireEvent.click(screen.getByRole('button', { name: /₹50\.00 पेमेंट जोड़ें/ }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'c1', amountPaise: 5000, method: 'upi' }));
  });
});

describe('PaymentConfirmPanel (voice payment)', () => {
  it('saves nothing until confirm is tapped', () => {
    const onConfirm = vi.fn();
    render(
      <PaymentConfirmPanel
        proposal={{ customerId: 'c1', amountPaise: 500000, method: 'cash' }}
        transcript="Lakshman ne paanch hazaar cash diye"
        customers={[lakshman]} dueBeforePaise={20000}
        onConfirm={onConfirm} onClose={vi.fn()}
      />,
    );
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /पेमेंट खाते में जोड़ें/ }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'c1', amountPaise: 500000, method: 'cash' }));
  });
});

describe('KhataView stock tab clarity (screenshot regression)', () => {
  it('regression: each item appears ONCE with a plain status badge; negative stock explains itself', () => {
    const negItem: Item = { ...sw, openingStockQty: 0 };
    const lowItem: Item = { id: 'b1', name: 'Bulb LED', brand: 'Philips', category: 'Bulb', model: '9W', aliases: [], pricePaise: 5000, unit: 'pc', active: true, openingStockQty: 3, lowStockQty: 5 };
    const okItem: Item = { id: 'f1', name: 'Ceiling Fan', brand: 'Havells', category: 'Fan', model: '1200mm', aliases: [], pricePaise: 210000, unit: 'pc', active: true, openingStockQty: 20 };
    render(
      <KhataView bills={[bill]} payments={[]} customers={[lakshman]} settings={defaultSettings} items={[negItem, lowItem, okItem]}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onDeleteCustomers={vi.fn()} onMergeCustomers={vi.fn()} onSaveStockAdjustment={vi.fn()} notify={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^स्टॉक$/ }));
    // sold 2 with 0 opening/purchase recorded → −2, explained instead of a bare confusing "-2 बाकी"
    expect(screen.getByText(/खरीद कम दर्ज है/)).toBeTruthy();
    expect(screen.getByText(/बेचा ज़्यादा, खरीदा कम दर्ज/)).toBeTruthy();
    expect(screen.getAllByText(/कम स्टॉक/).length).toBeGreaterThan(0);
    expect(screen.getByText(/स्टॉक में है/)).toBeTruthy();
    // no duplicate listing: the negative item is ONE row button (previously also repeated in a separate low-stock card)
    expect(screen.getAllByRole('button', { name: /Switch 16A/ })).toHaveLength(1);
    expect(screen.queryByText(/कम स्टॉक — सामान ख़त्म होने वाला है/)).toBeNull();
    // summary line counts
    expect(screen.getByText(/3 सामान track हो रहे हैं/)).toBeTruthy();
    expect(screen.getByText(/1 रिकॉर्ड में कमी/)).toBeTruthy();
  });
});

describe('ChatPanel', () => {
  it('answers a typed today-sales question via the offline parser when no proxy runs', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no proxy'))));
    render(
      <ChatPanel bills={[bill]} payments={[payment]} customers={[lakshman]} items={[sw]} settings={defaultSettings}
        onClose={vi.fn()} onViewBills={vi.fn()} onPaymentConfirmed={vi.fn()} onTakePayment={vi.fn()} notify={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText('लिखकर सवाल पूछें'), { target: { value: 'आज कितने की बिक्री हुई?' } });
    fireEvent.click(screen.getByRole('button', { name: 'पूछें' }));
    await waitFor(() => expect(screen.getByText(/कुल बिक्री/)).toBeTruthy());
    expect(document.body.textContent).toContain('₹200.00');
  });
});
