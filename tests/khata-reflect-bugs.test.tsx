// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { billBelongsToCustomer, deriveCustomers } from '../src/core/customers';
import { computeLedger } from '../src/core/ledger';
import { cloneForPakka } from '../src/core/bills';
import { defaultSettings, type Bill, type Customer } from '../src/core/types';
import KhataView from '../src/components/KhataView';

afterEach(() => cleanup());

const settings = { ...defaultSettings, taxPercent: 18, taxInclusive: true };
const lakshman: Customer = {
  id: 'c-real', name: 'Lakshman Garhwala', phone: '9717128868', aliases: ['Lakshmangarh wala'],
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
};
const pakkaBill = (over: Partial<Bill>): Bill => ({
  id: 'EB-1056-pakka', number: 1056, createdAt: '2026-12-27T13:23:00Z', savedAt: '2026-12-27T13:23:00Z',
  kind: 'pakka', customerName: 'Lakshmangarh wala', customerPhone: '9717128868',
  lines: [{ itemId: 'sw1', name: 'Switch', brand: 'Anchor', model: '', category: 'Switch', unit: 'pc', ratePaise: 549900, qty: 1 }],
  totalPaise: 549900, discountPaise: 0, ...over,
});

describe('khata reflecting saved पक्का bills', () => {
  it('regression: bill with a stale/duplicate customerId still lands in the real customer khata (same phone)', () => {
    const bill = pakkaBill({ customerId: 'c-duplicate-old' });
    expect(billBelongsToCustomer(bill, lakshman)).toBe(true);
    const ledger = computeLedger(lakshman, [bill], [], settings);
    expect(ledger.totalBoughtPaise).toBe(549900);
    expect(ledger.duePaise).toBe(549900);
  });

  it('regression: bill with stale customerId but matching alias name and no phone still lands in khata', () => {
    const bill = pakkaBill({ customerId: 'c-duplicate-old', customerPhone: '' });
    expect(billBelongsToCustomer(bill, lakshman)).toBe(true);
    expect(computeLedger(lakshman, [bill], [], settings).duePaise).toBe(549900);
  });

  it('guard: a bill whose id+name belong to ANOTHER customer does not double-count here even if a stray phone matches', () => {
    const bill = pakkaBill({ customerId: 'c-other', customerName: 'Ramesh Kumar' }); // phone still Lakshman's (copied field)
    expect(billBelongsToCustomer(bill, lakshman)).toBe(false);
    expect(computeLedger(lakshman, [bill], [], settings).duePaise).toBe(0);
  });

  it('guard: same name but a DIFFERENT phone must not merge into this customer', () => {
    const bill = pakkaBill({ customerId: 'c-other', customerPhone: '9999999999', customerName: 'Lakshman Garhwala' });
    expect(billBelongsToCustomer(bill, lakshman)).toBe(false);
  });

  it('regression: deriveCustomers keeps the FIRST bill-provided id so every same-phone bill belongs to the one master', () => {
    const b1 = pakkaBill({ id: 'b1', number: 1, customerId: 'c-first' });
    const b2 = pakkaBill({ id: 'b2', number: 2, customerId: 'c-second' });
    const masters = deriveCustomers([b1, b2]);
    expect(masters).toHaveLength(1);
    expect(masters[0].id).toBe('c-first');
    const ledger = computeLedger(masters[0], [b1, b2], [], settings);
    expect(ledger.bills).toHaveLength(2);
    expect(ledger.duePaise).toBe(2 * 549900);
  });

  it('regression: cloneForPakka carries the कच्चा customerId so the पक्का lands in the same khata', () => {
    const kaccha: Bill = {
      id: 'EB-1056-kaccha', number: 1056, createdAt: '2026-12-27T13:23:00Z', kind: 'kaccha',
      customerId: 'c-real', customerName: 'Lakshmangarh wala', customerPhone: '9717128868',
      lines: [{ itemId: 'sw1', name: 'Switch', brand: 'Anchor', model: '', category: 'Switch', unit: 'pc', ratePaise: 914800, qty: 1 }],
      discountPaise: 0,
    };
    const pakka = cloneForPakka(kaccha);
    expect(pakka.customerId).toBe('c-real');
    expect(pakka.kind).toBe('pakka');
  });

  it('ledger uses the bill total snapshot even when current tax settings differ (same number as Saved Bills must show)', () => {
    const bill = pakkaBill({ customerId: 'c-real' });
    const changed = { ...settings, taxPercent: 28, taxInclusive: false };
    expect(computeLedger(lakshman, [bill], [], changed).duePaise).toBe(549900);
  });
});

describe('KhataView search', () => {
  it('regression: khata search finds a customer by alias name and by spaced phone', () => {
    const bill = pakkaBill({ customerId: 'c-real' });
    render(
      <KhataView bills={[bill]} payments={[]} customers={[lakshman]} settings={settings}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    const search = screen.getByLabelText('ग्राहक खोजें');
    fireEvent.change(search, { target: { value: 'Lakshmangarh' } });
    expect(screen.getByText(/Lakshman Garhwala/)).toBeTruthy();
    fireEvent.change(search, { target: { value: '97171 28868' } });
    expect(screen.getByText(/Lakshman Garhwala/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'कोई नहींxyz' } });
    expect(screen.queryByText(/Lakshman Garhwala/)).toBeNull();
  });
});
