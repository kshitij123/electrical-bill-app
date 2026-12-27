// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PurchaseEntry from '../src/components/PurchaseEntry';
import BiziReports from '../src/components/BiziReports';
import { defaultSettings, type Bill, type Customer, type Supplier } from '../src/core/types';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const supplier: Supplier = { id: 's1', name: 'Anchor Distributor', phone: '9000000002', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 8000, unit: 'pc', active: true };
const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const bill: Bill = {
  id: 'EB-1', number: 1, createdAt: '2026-12-01T10:00:00Z', savedAt: '2026-12-01T10:00:00Z', kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 1 }],
  totalPaise: 10000, taxablePaise: 8475, taxPaise: 1525, discountPaise: 0,
};

describe('PurchaseEntry', () => {
  it('adds an item line and saves purchase with total', () => {
    const onSavePurchase = vi.fn();
    render(<PurchaseEntry suppliers={[supplier]} items={[item]} onSavePurchase={onSavePurchase} onSaveSupplier={vi.fn()} notify={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('खरीद का सामान खोजें'), { target: { value: 'anchor' } });
    fireEvent.click(screen.getByRole('button', { name: 'जोड़ें +' }));
    fireEvent.click(screen.getByRole('button', { name: /खरीद जोड़ें/ }));
    expect(onSavePurchase).toHaveBeenCalledWith(expect.objectContaining({ supplierId: 's1', totalPaise: 8000 }));
    expect(onSavePurchase.mock.calls[0][0].lines[0]).toMatchObject({ itemId: 'sw1', qty: 1 });
  });
});

describe('BiziReports', () => {
  it('shows day-book closing, ageing row with WhatsApp reminder link', () => {
    render(
      <BiziReports
        bills={[bill]} payments={[]} supplierPayments={[]} purchases={[]} returns={[]} expenses={[]}
        customers={[lakshman]} suppliers={[supplier]} settings={{ ...defaultSettings, shopState: 'Rajasthan' }}
        onSaveExpense={vi.fn()} onImportOpening={vi.fn()} notify={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/रोज़मेल/).length).toBeGreaterThan(0);
    expect(screen.getByText(/उधारी की उम्र/)).toBeTruthy();
    const link = screen.getByText(/WhatsApp याद दिलाएँ/).closest('a') as HTMLAnchorElement;
    expect(link.href).toContain('wa.me/919812345678');
    expect(decodeURIComponent(link.href)).toContain('₹100.00');
  });
});
