// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { Item } from '../src/core/types';

const items: Item[] = [
  { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true },
  { id: 'tl1', name: 'Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: ['tubelight'], pricePaise: 31000, unit: 'pc', active: true },
];

let store = new Map<string, string>();
let failHistoryWrites = false;

beforeEach(() => {
  store = new Map();
  failHistoryWrites = false;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failHistoryWrites && k === 'eb_history_v1') throw new Error('QuotaExceededError');
      store.set(k, String(v));
    },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/inventory.json')) return new Response(JSON.stringify(items), { status: 200 });
    return new Response('{}', { status: 404 });
  }));
  vi.stubGlobal('print', vi.fn());
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function renderApp() {
  render(<App />);
  await screen.findByText(/Anchor Switch 16A/);
}

const savedBills = () => JSON.parse(store.get('eb_history_v1') || '[]');

describe('App: save flow (common Bills place)', () => {
  it('build → type customer → Save Bill stores the bill with Rajasthan Electricals seller and starts a fresh bill', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    await screen.findByRole('heading', { name: /बिल #EB1042/ });
    fireEvent.change(screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/), { target: { value: 'Ramesh Kumar' } });

    fireEvent.click(screen.getAllByText(/बिल सेव करें/)[0]);
    await waitFor(() => expect(savedBills()).toHaveLength(1));
    expect(savedBills()[0]).toMatchObject({
      number: 1042, customerName: 'Ramesh Kumar', sellerName: 'राजस्थान इलेक्ट्रिकल्स', status: 'saved',
    });
    expect(savedBills()[0].lines).toHaveLength(1);
    // fresh bill started at the next number, customer cleared
    await screen.findByRole('heading', { name: /बिल #EB1043/ });
    expect((screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/) as HTMLInputElement).value).toBe('');
    // window.print NOT called by Save
    expect(window.print).not.toHaveBeenCalled();

    // …and the bill is visible in the Bills library
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // Save-only कच्चा now also waits in the गोदाम queue, so the name renders in queue + list rows.
    expect((await screen.findAllByText('Ramesh Kumar')).length).toBeGreaterThan(0);
    expect(screen.getByText(/विक्रेता: राजस्थान इलेक्ट्रिकल्स/)).toBeTruthy();
  });

  it('गोदाम पर्ची print saves exactly one कच्चा record (sent), calls print once, and advances the number', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    fireEvent.click(screen.getByText(/गोदाम पर्ची प्रिंट करें/));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    expect(savedBills()).toHaveLength(1);
    expect(savedBills()[0]).toMatchObject({ status: 'printed', number: 1042, kind: 'kaccha', warehouseState: 'sent' });
    await screen.findByRole('heading', { name: /बिल #EB1043/ });

    // Reprinting the picking slip from Bills must not create a duplicate or renumber.
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    const slipButtons = await screen.findAllByText(/^🖨 गोदाम पर्ची प्रिंट$/);
    fireEvent.click(slipButtons[0]);
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(2));
    expect(savedBills()).toHaveLength(1);
  });

  it('Save/Print are disabled on an empty bill', async () => {
    await renderApp();
    expect(screen.getAllByText(/बिल सेव करें/)[0]).toHaveProperty('disabled', true);
    expect(screen.getByText(/गोदाम पर्ची प्रिंट करें/)).toHaveProperty('disabled', true);
  });

  it('storage quota failure on save: loud toast, bill stays on screen, nothing stored', async () => {
    await renderApp();
    failHistoryWrites = true;
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    fireEvent.click(screen.getAllByText(/बिल सेव करें/)[0]);
    await screen.findByText(/सेव नहीं हो पाया — ब्राउज़र स्टोरेज भर गया/);
    expect(savedBills()).toHaveLength(0);
    // still on the same bill, not advanced/cleared
    expect(screen.getByRole('heading', { name: /बिल #EB1042/ })).toBeTruthy();
  });

  it('regression: a failed bill save must not leave a ghost ₹0/₹0 customer in khata', async () => {
    await renderApp();
    failHistoryWrites = true;
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    fireEvent.change(screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/), { target: { value: 'Lakshman Nagarwala' } });
    fireEvent.click(screen.getAllByText(/बिल सेव करें/)[0]);
    await screen.findByText(/सेव नहीं हो पाया — ब्राउज़र स्टोरेज भर गया/);
    expect(JSON.parse(store.get('eb_customers_v1') || '[]')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /खाता/ }));
    expect(await screen.findByText(/अभी कोई ग्राहक नहीं मिला/)).toBeTruthy();
  });

  it('regression: old ₹0 ghost customer in storage is deleted on load; खाली ग्राहक हटाएँ removes a कच्चा-only master', async () => {
    store.set('eb_customers_v1', JSON.stringify([
      { id: 'c-ghost', name: 'Lakshman Nagarwala', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'c-kaccha', name: 'Kaccha Only', phone: '', aliases: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ]));
    store.set('eb_history_v1', JSON.stringify([{
      id: 'K1', number: 1042, createdAt: '2026-12-27T10:00:00.000Z', savedAt: '2026-12-27T10:00:00.000Z',
      kind: 'kaccha', customerId: 'c-kaccha', customerName: 'Kaccha Only', customerPhone: '',
      lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 14500, qty: 1 }],
      discountPaise: 0,
    }]));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderApp();
    // Pure ghost (no bill references) deleted from storage by the load-time prune
    await waitFor(() => expect(JSON.parse(store.get('eb_customers_v1') || '[]').map((c: { id: string }) => c.id)).toEqual(['c-kaccha']));

    fireEvent.click(screen.getByRole('button', { name: /खाता/ }));
    fireEvent.click(await screen.findByText(/खाली ग्राहक हटाएँ/));
    await waitFor(() => expect(JSON.parse(store.get('eb_customers_v1') || '[]')).toEqual([]));
    // कच्चा bill survives, its customer link cleared
    const bills = savedBills();
    expect(bills).toHaveLength(1);
    expect(bills[0].customerId).toBeUndefined();
  });

  it('Bills tab Copy-to-new-bill clones lines+customer into a fresh draft without touching the saved bill', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
    fireEvent.change(screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/), { target: { value: 'Suresh' } });
    fireEvent.click(screen.getAllByText(/बिल सेव करें/)[0]);
    await waitFor(() => expect(savedBills()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    fireEvent.click(await screen.findByText(/नए बिल में कॉपी करें/));
    await screen.findByRole('heading', { name: /बिल #EB1043/ });
    expect((screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/) as HTMLInputElement).value).toBe('Suresh');
    expect(savedBills()).toHaveLength(1);
    expect(savedBills()[0].number).toBe(1042);
  });

  it('regression: deleting a पक्का from Bills cleans its वापसी, unlinks its payment, and frees the कच्चा', async () => {
    const line = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 14500, qty: 2 };
    const base = { number: 1042, createdAt: '2026-12-27T10:00:00.000Z', savedAt: '2026-12-27T10:00:00.000Z', customerName: 'Suresh', customerPhone: '', customerId: 'c1', lines: [line], discountPaise: 0, totalPaise: 28900 };
    store.set('eb_history_v1', JSON.stringify([
      { ...base, id: 'P1', kind: 'pakka', sourceBillId: 'K1', sourceBillNumber: 1042 },
      { ...base, id: 'K1', kind: 'kaccha', warehouseState: 'completed', servantReturnedAt: '2026-12-27T10:30:00.000Z', pakkaBillId: 'P1' },
    ]));
    store.set('eb_customers_v1', JSON.stringify([{ id: 'c1', name: 'Suresh', phone: '', aliases: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }]));
    store.set('eb_payments_v1', JSON.stringify([{ id: 'pay1', customerId: 'c1', amountPaise: 10000, date: '2026-12-28T10:00:00.000Z', method: 'cash', billId: 'P1', source: 'manual', createdAt: '2026-12-28T10:00:00.000Z', updatedAt: '2026-12-28T10:00:00.000Z' }]));
    store.set('eb_returns_v1', JSON.stringify([{ id: 'ret1', customerId: 'c1', billId: 'P1', billNumber: 1042, date: '2026-12-28T10:00:00.000Z', lines: [{ ...line, qty: 1 }], amountPaise: 14500, createdAt: '2026-12-28T10:00:00.000Z' }]));
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // पक्का row (first हटाएँ) — confirm text must warn about वापसी + payment link cleanup
    fireEvent.click((await screen.findAllByText('हटाएँ'))[0]);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('वापसी (credit note) भी हटेगी'));

    await waitFor(() => expect(savedBills()).toHaveLength(1));
    expect(savedBills()[0]).toMatchObject({ id: 'K1', kind: 'kaccha', warehouseState: 'returned' });
    expect(savedBills()[0].pakkaBillId).toBeUndefined();
    expect(JSON.parse(store.get('eb_returns_v1') || '[]')).toEqual([]);
    const storedPayments = JSON.parse(store.get('eb_payments_v1') || '[]');
    expect(storedPayments).toHaveLength(1);
    expect(storedPayments[0].billId).toBeUndefined();
    expect(storedPayments[0].amountPaise).toBe(10000);
  });
});

describe('App: AI assistant button (real-browser regression)', () => {
  it('regression: FAB aria-label must not collide with the chat input label', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'दुकान AI सहायक खोलें' }));
    // Before the fix the FAB aria-label was "बोलकर या लिखकर सवाल पूछें", which also matched the input label.
    expect(screen.getAllByLabelText(/लिखकर सवाल पूछें/)).toHaveLength(1);
    expect(screen.getByLabelText('लिखकर सवाल पूछें')).toBeTruthy();
    expect(screen.getByText(/दुकान AI सहायक/)).toBeTruthy();
  });
});
