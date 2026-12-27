// @vitest-environment jsdom
// Regression tests for workflows promised in USER-GUIDE.md (Steps 4–8, 10, 14, 15, 17).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import KhataView from '../src/components/KhataView';
import PaymentEntry from '../src/components/PaymentEntry';
import BiziReports from '../src/components/BiziReports';
import { defaultSettings, emptyBill, type Bill, type Customer, type Item, type Purchase } from '../src/core/types';
import { localDayISO } from '../src/core/daybook';

const appItems: Item[] = [
  { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true },
];
const swLine = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', unit: 'pc', ratePaise: 14500, qty: 3 };

let store = new Map<string, string>();
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    String(url).includes('/inventory.json')
      ? new Response(JSON.stringify(appItems), { status: 200 })
      : new Response('{}', { status: 404 })));
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('confirm', vi.fn(() => true));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const savedBills = () => JSON.parse(store.get('eb_history_v1') || '[]') as Bill[];
const qtyInputs = () => screen.getAllByLabelText('मात्रा').filter((el) => el.tagName === 'INPUT');
const preview = () => within(document.querySelector('.bills-preview') as HTMLElement);

async function renderApp() {
  render(<App />);
  await screen.findByText(/Anchor Switch 16A/);
}

/** Build EB1042 ×3 and SAVE ONLY (no print) — Guide Step 4 path 1. */
async function saveOnlyKaccha() {
  await renderApp();
  fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
  fireEvent.change(qtyInputs()[0], { target: { value: '3' } });
  fireEvent.change(screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/), { target: { value: 'Ramesh Kumar' } });
  fireEvent.click(screen.getAllByText(/कच्चा बिल सेव करें/)[0]);
  await waitFor(() => expect(savedBills()).toHaveLength(1));
  expect(savedBills()[0]).toMatchObject({ number: 1042, kind: 'kaccha' });
  expect(savedBills()[0].warehouseState).toBeUndefined(); // save-only: never printed/sent
}

describe('Guide Step 4+5+6: save-only कच्चा waits in queue, servant tick, then पक्का', () => {
  it('save-only kaccha (no print) shows the ✓ servant tick on its own Saved-Bills row (no duplicate queue copy), and the full flow completes', async () => {
    await saveOnlyKaccha();
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // The bill appears ONCE (no separate queue copy) with the tick on its row.
    expect(screen.queryByText('गोदाम में भेजे गए कच्चे बिल')).toBeNull();
    expect(screen.getAllByText('#EB1042')).toHaveLength(1); // exactly one row for this bill
    // … with the servant-return tick (Step 5) …
    fireEvent.click(await screen.findByText(/✓ सर्वेंट लौट आया/));
    await waitFor(() => expect(savedBills()[0].warehouseState).toBe('returned'));
    // … and then the पक्का action on the same number (Step 6).
    fireEvent.click(await screen.findByText(/पक्का बिल बनाएँ →/));
    await screen.findByRole('heading', { name: /बिल #EB1042 · पक्का बिल/ });
    expect(screen.getByText(/कच्चा बिल #EB1042 से लिंक/)).toBeTruthy();

    fireEvent.click(screen.getByText(/पक्का बिल प्रिंट करें/));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    const bills = savedBills();
    expect(bills).toHaveLength(2);
    expect(bills.find((b) => b.kind === 'pakka')).toMatchObject({ number: 1042, sourceBillNumber: 1042 });
    expect(bills.find((b) => b.kind === 'kaccha')).toMatchObject({ warehouseState: 'completed' });
  });
});

describe('Guide Step 7: typed कच्चा number when servant has NOT returned', () => {
  it('lands on Saved Bills with that कच्चा preview open and its tick/pakka actions reachable (no dead end)', async () => {
    await saveOnlyKaccha();
    fireEvent.click(screen.getByText(/पक्का बिल बनाएँ \(कच्चा नंबर डालें\)/));
    fireEvent.change(screen.getByLabelText('कच्चा बिल नंबर'), { target: { value: '1042' } });
    fireEvent.click(screen.getByText(/खोजें → पक्का शुरू करें/));
    // Gated toast + Bills view, with the kaccha bill itself opened …
    await screen.findByText(/गोदाम में है — पहले/);
    await screen.findByRole('heading', { name: /बिल #EB1042 — जैसा सेव हुआ था/ });
    // … and the tick right there in the opened bill.
    fireEvent.click(await preview().findByText(/✓ सर्वेंट लौट आया/));
    await waitFor(() => expect(savedBills()[0].warehouseState).toBe('returned'));
    // After the tick, the same opened bill offers पक्का creation.
    fireEvent.click(await preview().findByText(/पक्का बिल बनाएँ →/));
    await screen.findByRole('heading', { name: /बिल #EB1042 · पक्का बिल/ });
  });
});

describe('Guide Step 8: opening a saved कच्चा bill (देखें) exposes servant/pakka actions', () => {
  it('printed कच्चा opened from the list: tick in preview, then पक्का button in preview', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    fireEvent.click(screen.getByText(/गोदाम पर्ची प्रिंट करें/));
    await waitFor(() => expect(savedBills()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // Open the bill itself from the list (देखें), not only via the queue row.
    const viewBtns = await screen.findAllByRole('button', { name: 'देखें' });
    fireEvent.click(viewBtns[0]);
    await screen.findByRole('heading', { name: /बिल #EB1042 — जैसा सेव हुआ था/ });
    fireEvent.click(await preview().findByText(/✓ सर्वेंट लौट आया/));
    await waitFor(() => expect(savedBills()[0].warehouseState).toBe('returned'));
    fireEvent.click(await preview().findByText(/पक्का बिल बनाएँ →/));
    await screen.findByRole('heading', { name: /बिल #EB1042 · पक्का बिल/ });
  });
});

describe('Guide Step 17: deleting a पक्का unlinks its कच्चा back into the queue', () => {
  it('after पक्का delete, the कच्चा reappears in the warehouse queue', async () => {
    const kaccha: Bill = {
      ...emptyBill(1042, '2026-12-27T10:00:00.000Z', { customerName: 'Ramesh' }, 'kaccha'),
      id: 'EB-1042-x-kaccha', savedAt: '2026-12-27T10:00:00.000Z', status: 'printed',
      warehouseState: 'completed', pakkaBillId: 'EB-1042-y-pakka',
      lines: [{ ...swLine }],
    };
    const pakka: Bill = {
      ...emptyBill(1042, '2026-12-27T11:00:00.000Z', { customerName: 'Ramesh' }, 'pakka'),
      id: 'EB-1042-y-pakka', savedAt: '2026-12-27T11:00:00.000Z', status: 'printed',
      sourceBillId: 'EB-1042-x-kaccha', sourceBillNumber: 1042,
      lines: [{ ...swLine }],
    };
    store.set('eb_history_v1', JSON.stringify([pakka, kaccha]));
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // Completed pair: no servant tick on the कच्चा row yet.
    await waitFor(() => expect(screen.queryByText(/✓ सर्वेंट लौट आया/)).toBeNull());
    // Delete the पक्का row (first हटाएँ in the list = पक्का, newest first).
    const deleteBtns = await screen.findAllByRole('button', { name: 'हटाएँ' });
    fireEvent.click(deleteBtns[0]);
    await waitFor(() => expect(savedBills()).toHaveLength(1));
    expect(savedBills()[0]).toMatchObject({ number: 1042, kind: 'kaccha' });
    expect(savedBills()[0].pakkaBillId).toBeUndefined();
    // Kaccha row offers the tick/pakka actions again (single row, no queue copy).
    expect(await screen.findByText(/✓ सर्वेंट लौट आया|पक्का बिल बनाएँ →/)).toBeTruthy();
    expect(screen.queryByText('गोदाम में भेजे गए कच्चे बिल')).toBeNull();
  });
});

// ---------- component-level guide flows ----------

const lakshman: Customer = { id: 'c1', name: 'Lakshman Garhwala', phone: '9812345678', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const stockItem: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 10000, unit: 'pc', active: true, openingStockQty: 50 };
const pakkaSale: Bill = {
  id: 'EB-1', number: 1, createdAt: '2026-12-27T09:00:00Z', savedAt: '2026-12-27T09:00:00Z', kind: 'pakka',
  customerId: 'c1', customerName: 'Lakshman Garhwala',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 10000, qty: 2 }],
  totalPaise: 20000, discountPaise: 0,
};
const purchase: Purchase = {
  id: 'PUR1', supplierId: 's1', supplierName: 'Anchor distributor', date: '2026-12-27T12:00:00Z', billRef: 'INV-2041',
  lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 9000, qty: 20 }],
  totalPaise: 180000, createdAt: '2026-12-27T12:00:00Z', updatedAt: '2026-12-27T12:00:00Z',
};

describe('Guide Step 14.4: clicking a stock item shows its movement history', () => {
  it('stock row expands to bill/purchase movements with running balance', () => {
    render(
      <KhataView bills={[pakkaSale]} payments={[]} customers={[lakshman]} settings={defaultSettings}
        items={[stockItem]} purchases={[purchase]}
        onSavePayment={vi.fn()} onEditPayment={vi.fn()} onDeletePayment={vi.fn()} onMergeCustomers={vi.fn()} notify={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'स्टॉक' }));
    fireEvent.click(screen.getByRole('button', { name: /Anchor Switch 16A/ }));
    // Sale -2 (opening 50 -> 48) then purchase +20 (-> 68), labels from the movements.
    expect(screen.getByText(/बिल #1/)).toBeTruthy();
    expect(screen.getByText(/खरीद \(INV-2041\)/)).toBeTruthy();
    expect(screen.getAllByText(/48/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/68/).length).toBeGreaterThan(0);
  });
});

describe('Guide Step 10.4: payment can be linked to a specific bill from the form', () => {
  it('PaymentEntry bill selector saves the chosen billId', () => {
    const onSave = vi.fn();
    render(
      <PaymentEntry customers={[lakshman]} bills={[pakkaSale]} dueByCustomerId={{ c1: 20000 }}
        onSave={onSave} notify={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText(/किसी बिल से जोड़ें/), { target: { value: 'EB-1' } });
    fireEvent.change(screen.getByLabelText('रकम रुपये में'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: /पेमेंट जोड़ें/ }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'c1', billId: 'EB-1', amountPaise: 20000 }));
  });
});

describe('Guide Step 15.1: day-book shows today’s expense notes', () => {
  it('expense note appears in the रोज़मेल section', () => {
    render(
      <BiziReports
        bills={[]} payments={[]} supplierPayments={[]} purchases={[]} returns={[]}
        expenses={[{ id: 'EXP1', amountPaise: 5000, date: `${localDayISO()}T10:00:00.000Z`, note: 'चाय खर्च', createdAt: `${localDayISO()}T10:00:00.000Z` }]}
        customers={[]} suppliers={[]} settings={defaultSettings}
        onSaveExpense={vi.fn()} onImportOpening={vi.fn()} notify={vi.fn()} />,
    );
    expect(screen.getByText(/चाय खर्च/)).toBeTruthy();
  });
});
