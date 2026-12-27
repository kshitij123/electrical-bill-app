// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { applyFoundQuantities } from '../src/core/bill';
import { cloneForPakka, filterBills, findKacchaByNumber, findPakkaFor, findSourceBillByNumber, isPakkaGateOpen, markKacchaCompleted, parseBillReference } from '../src/core/bills';
import { buildDocument, buildPickingSlip, buildReceipt } from '../src/core/print';
import { defaultSettings, emptyBill, type Bill, type Item } from '../src/core/types';
import { normalizeBill } from '../src/data/storage';
import { validateVoiceParse } from '../src/voice/types';

const swLine = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', unit: 'pc', ratePaise: 14500, qty: 3 };
const tlLine = { itemId: 'tl1', name: 'Tube Light 20W', brand: 'Philips', model: '20W', unit: 'pc', ratePaise: 31000, qty: 4 };

const kacchaBill = (patch: Partial<Bill> = {}): Bill => ({
  ...emptyBill(1042, '2026-12-27T10:00:00.000Z', { customerName: 'Ramesh' }, 'kaccha'),
  id: 'EB-1042-x-kaccha',
  savedAt: '2026-12-27T10:00:00.000Z',
  status: 'printed',
  warehouseState: 'sent',
  sentAt: '2026-12-27T10:01:00.000Z',
  lines: [{ ...swLine }, { ...tlLine }],
  discountPaise: 1000,
  ...patch,
});

describe('कच्चा schema + migration', () => {
  it('legacy bills (no kind) migrate as pakka so they never enter the warehouse queue', () => {
    const b = normalizeBill({
      number: 1042, createdAt: '2026-12-27T10:00:00.000Z', lines: [swLine], discountPaise: 0,
    })!;
    expect(b.kind).toBe('pakka');
    expect(b.warehouseState).toBeUndefined();
  });

  it('explicit kaccha round-trips kind, warehouse state and links defensively', () => {
    const b = normalizeBill({
      ...kacchaBill({ warehouseState: 'returned', servantReturnedAt: '2026-12-27T10:05:00.000Z' }),
      kind: 'bogus',
    })!;
    expect(b.kind).toBe('pakka'); // unknown kind never becomes kaccha
    const k = normalizeBill({ ...kacchaBill(), warehouseState: 'weird' })!;
    expect(k.kind).toBe('kaccha');
    expect(k.warehouseState).toBeUndefined();
    expect(k.sentAt).toBe('2026-12-27T10:01:00.000Z');
  });
});

describe('link helpers + servant gate', () => {
  it('finds kaccha by EB-prefixed reference and parses references', () => {
    expect(parseBillReference('EB1042')).toBe(1042);
    expect(parseBillReference('#1042')).toBe(1042);
    expect(parseBillReference('nahi hai')).toBeNull();
    expect(findKacchaByNumber([kacchaBill()], 'EB1042')?.number).toBe(1042);
    expect(findKacchaByNumber([{ ...kacchaBill(), kind: 'pakka' }], 1042)).toBeNull();
  });

  it('findSourceBillByNumber falls back to the original legacy bill (EB1045 saved before the feature)', () => {
    // Legacy EB1045: saved before kind existed → migrated to pakka, no sourceBillId.
    const legacy = normalizeBill({
      number: 1045, createdAt: '2026-12-27T09:00:00.000Z', lines: [{ ...swLine }], discountPaise: 0,
    })!;
    expect(legacy.kind).toBe('pakka');
    expect(findKacchaByNumber([legacy], 1045)).toBeNull(); // explicit-kaccha lookup misses it (the reported bug)
    expect(findSourceBillByNumber([legacy], 'EB1045')?.number).toBe(1045);
    // A पक्का that itself links to a कच्चा is never treated as a source…
    const linkedPakka = { ...legacy, id: 'x', sourceBillId: 'EB-1045-k-kaccha' };
    expect(findSourceBillByNumber([linkedPakka], 1045)).toBeNull();
    // …and an explicit कच्चा always wins over a legacy same-number record.
    const k = kacchaBill({ number: 1045 });
    expect(findSourceBillByNumber([legacy, k], 1045)?.kind).toBe('kaccha');
  });

  it('cloneForPakka keeps number/rates/customer/discount, sets links, starts at requested qty', () => {
    const p = cloneForPakka(kacchaBill());
    expect(p).toMatchObject({
      number: 1042, kind: 'pakka', sourceBillId: 'EB-1042-x-kaccha', sourceBillNumber: 1042,
      customerName: 'Ramesh', discountPaise: 1000,
    });
    expect(p.id).toBeUndefined();
    expect(p.lines).toEqual([{ ...swLine }, { ...tlLine }]);
  });

  it('gate: sent is closed, returned (or timestamp) is open', () => {
    expect(isPakkaGateOpen(kacchaBill({ warehouseState: 'sent' }))).toBe(false);
    expect(isPakkaGateOpen(kacchaBill({ warehouseState: 'returned' }))).toBe(true);
    expect(isPakkaGateOpen(kacchaBill({ warehouseState: undefined, servantReturnedAt: '2026-12-27T10:05:00.000Z' }))).toBe(true);
  });

  it('findPakkaFor + markKacchaCompleted link the pair both ways', () => {
    const k = kacchaBill({ warehouseState: 'returned' });
    const p = { ...cloneForPakka(k), id: 'EB-1042-y-pakka' };
    expect(findPakkaFor([k, p], k)?.id).toBe('EB-1042-y-pakka');
    const done = markKacchaCompleted([k, p], p);
    expect(done[0]).toMatchObject({ warehouseState: 'completed', pakkaBillId: 'EB-1042-y-pakka' });
    expect(findPakkaFor([k], k)).toBeNull();
  });

  it('filterBills finds both documents by number and by kind word', () => {
    const k = kacchaBill();
    const p = { ...cloneForPakka(k), id: 'EB-1042-y-pakka', savedAt: '2026-12-27T11:00:00.000Z' };
    expect(filterBills([k, p], '1042')).toHaveLength(2);
    expect(filterBills([k, p], 'पक्का')).toEqual([p]);
    expect(filterBills([k, p], 'kaccha')).toEqual([k]);
  });
});

describe('applyFoundQuantities', () => {
  it('sets found qty (2 for 3 requested) and removes 0-found lines', () => {
    const next = applyFoundQuantities(kacchaBill(), [
      { itemId: 'sw1', qty: 2 },
      { itemId: 'tl1', qty: 0 },
      { itemId: 'unknown', qty: 5 },
    ]);
    expect(next.lines).toEqual([{ ...swLine, qty: 2 }]);
  });
});

describe('picking slip vs pakka receipt', () => {
  it('गोदाम पर्ची: serial + requested qty + blank found box, NO rates or totals', () => {
    const slip = buildPickingSlip(kacchaBill(), defaultSettings);
    expect(slip.variant).toBe('picking');
    expect(slip.kindLabel).toBe('कच्चा बिल — गोदाम पर्ची');
    expect(slip.lines[0]).toMatchObject({ label: '1. Anchor Switch 16A (16A)', qty: 3, foundBox: true });
    expect(slip.lines[0].amountPaise).toBeUndefined();
    expect(slip.totalPaise).toBe(0);
    expect(slip.footer).toMatch(/मिला हुआ नंबर/);
    expect(buildDocument(kacchaBill(), defaultSettings).variant).toBe('picking');
  });

  it('पक्का receipt: stamp + कच्चा reference line, totals from found lines only', () => {
    const p = applyFoundQuantities(cloneForPakka(kacchaBill()), [{ itemId: 'sw1', qty: 2 }, { itemId: 'tl1', qty: 0 }]);
    const r = buildReceipt(p, { ...defaultSettings, taxPercent: 0 });
    expect(r.variant).toBe('receipt');
    expect(r.kindLabel).toBe('पक्का बिल');
    expect(r.sourceLine).toBe('कच्चा बिल #EB1042 के विरुद्ध');
    expect(r.totalPaise).toBe(2 * 14500 - 1000);
  });
});

const items: Item[] = [
  { id: 'fan1', name: 'Ceiling Fan', brand: 'Crompton', category: 'Fan', model: '48 inch', aliases: ['pankha'], pricePaise: 210000, unit: 'pc', active: true },
];

describe('voice पक्का entry', () => {
  it('extracts referenceBillNumber from LLM output and drops the reference echo line', () => {
    const r = validateVoiceParse('EB1042 ka pakka bill, pankha do mila', {
      customerName: null, customerPhone: null, referenceBillNumber: 'EB-1042',
      lines: [
        { itemId: 'fan1', quantity: 2, spokenText: 'pankha do', confidence: 0.9 },
        { itemId: null, quantity: 1, spokenText: 'EB1042 ka pakka bill', confidence: 0.4 },
      ],
      unmatched: [],
    }, items);
    expect(r.referenceBillNumber).toBe('1042');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ itemId: 'fan1', quantity: 2 });
  });

  it('rescues the reference deterministically when the LLM omits it; qty 0 survives for not-found', () => {
    const r = validateVoiceParse('pakka bill 1042 banao, pankha zero mila', {
      customerName: null, customerPhone: null,
      lines: [{ itemId: 'fan1', quantity: 0, spokenText: 'pankha zero', confidence: 0.9 }],
      unmatched: [],
    }, items);
    expect(r.referenceBillNumber).toBe('1042');
    expect(r.lines[0].quantity).toBe(0);
  });
});

// ---------- App end-to-end: कच्चा slip → queue → gate → पक्का ----------

const appItems: Item[] = [
  { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true },
  { id: 'tl1', name: 'Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: ['tubelight'], pricePaise: 31000, unit: 'pc', active: true },
];

let store = new Map<string, string>();
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/inventory.json')) return new Response(JSON.stringify(appItems), { status: 200 });
    return new Response('{}', { status: 404 });
  }));
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('confirm', vi.fn(() => true));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const savedBills = () => JSON.parse(store.get('eb_history_v1') || '[]') as Bill[];

/** QtyStepper inputs only (its wrapper div carries the same aria-label). */
const qtyInputs = () => screen.getAllByLabelText('मात्रा').filter((el) => el.tagName === 'INPUT');

async function renderApp() {
  render(<App />);
  await screen.findByText(/Anchor Switch 16A/);
}

/** Build EB1042 (switch x3, tubelight x4), print the गोदाम पर्ची, land in Bills queue as 'sent'. */
async function sendKacchaToWarehouse() {
  await renderApp();
  fireEvent.click(screen.getAllByText('जोड़ें +')[0]);
  fireEvent.click(screen.getAllByText('जोड़ें +')[1]);
  const qtys = qtyInputs();
  fireEvent.change(qtys[0], { target: { value: '3' } });
  fireEvent.change(qtys[1], { target: { value: '4' } });
  fireEvent.click(screen.getByText(/गोदाम पर्ची प्रिंट करें/));
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  expect(savedBills()).toHaveLength(1);
  expect(savedBills()[0]).toMatchObject({ number: 1042, kind: 'kaccha', warehouseState: 'sent' });
}

describe('App: कच्चा → सर्वेंट → पक्का flow', () => {
  it('queue appears after the slip; पक्का button is gated until सर्वेंट लौट आया ✓', async () => {
    await sendKacchaToWarehouse();
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    // No separate queue copy: the कच्चा shows once, with the tick on its own row.
    expect(screen.queryByText('गोदाम में भेजे गए कच्चे बिल')).toBeNull();
    expect((await screen.findAllByText(/✓ सर्वेंट लौट आया/)).length).toBeGreaterThan(0);
    // Gate: no पक्का creation from the queue row while the servant is out.
    expect(screen.queryByText(/पक्का बिल बनाएँ →/)).toBeNull();
    // Typed-number entry is gated too: jumping to the Bill tab and searching 1042 must not open a पक्का.
    fireEvent.click(screen.getByRole('button', { name: /^बिल$/ }));
    fireEvent.click(screen.getByText(/पक्का बिल बनाएँ \(कच्चा नंबर डालें\)/));
    fireEvent.change(screen.getByLabelText('कच्चा बिल नंबर'), { target: { value: '1042' } });
    fireEvent.click(screen.getByText(/खोजें → पक्का शुरू करें/));
    await screen.findByText(/गोदाम में है — पहले/);
    expect(savedBills()).toHaveLength(1);

    // Servant returns → gate opens.
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    fireEvent.click((await screen.findAllByText(/✓ सर्वेंट लौट आया/))[0]);
    await waitFor(() => expect(savedBills()[0].warehouseState).toBe('returned'));
    expect(savedBills()[0].servantReturnedAt).toBeTruthy();
    expect((await screen.findAllByText(/पक्का बिल बनाएँ →/)).length).toBeGreaterThan(0);
  });

  it('typed कच्चा number opens the linked पक्का (same number); found-qty edit; print completes the pair and number increments once', async () => {
    await sendKacchaToWarehouse();
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    fireEvent.click(await screen.findByText(/✓ सर्वेंट लौट आया/));
    await waitFor(() => expect(savedBills()[0].warehouseState).toBe('returned'));

    // Back on Bill tab, type the कच्चा number (the "write" path).
    fireEvent.click(screen.getByRole('button', { name: /^बिल$/ }));
    fireEvent.click(screen.getByText(/पक्का बिल बनाएँ \(कच्चा नंबर डालें\)/));
    fireEvent.change(screen.getByLabelText('कच्चा बिल नंबर'), { target: { value: 'EB1042' } });
    fireEvent.click(screen.getByText(/खोजें → पक्का शुरू करें/));

    // पक्का draft: same number 1042, linked note, lines pre-filled at requested qty.
    await screen.findByRole('heading', { name: /बिल #EB1042 · पक्का बिल/ });
    expect(screen.getByText(/कच्चा बिल #EB1042 से लिंक/)).toBeTruthy();
    const qtys = qtyInputs();
    expect((qtys[0] as HTMLInputElement).value).toBe('3');
    // Servant found only 2 switches (pen correction transcribed); tubelights all 4 found.
    fireEvent.change(qtys[0], { target: { value: '2' } });

    fireEvent.click(screen.getByText(/पक्का बिल प्रिंट करें/));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(2));

    const bills = savedBills();
    expect(bills).toHaveLength(2);
    const pakka = bills.find((b) => b.kind === 'pakka')!;
    expect(pakka).toMatchObject({ number: 1042, sourceBillNumber: 1042, status: 'printed' });
    expect(pakka.lines.map((l) => [l.itemId, l.qty])).toEqual([['sw1', 2], ['tl1', 4]]);
    const kaccha = bills.find((b) => b.kind === 'kaccha')!;
    expect(kaccha).toMatchObject({ warehouseState: 'completed', pakkaBillId: pakka.id });

    // Number consumed exactly once: the next fresh कच्चा draft is 1043, not 1044.
    await screen.findByRole('heading', { name: /बिल #EB1043 · कच्चा बिल/ });
    // Queue is cleared; searching 1042 in Bills shows the pair.
    fireEvent.click(screen.getByRole('button', { name: /सहेजे गए बिल/ }));
    await waitFor(() => expect(screen.queryByText(/✓ सर्वेंट लौट आया/)).toBeNull());
    fireEvent.change(screen.getByLabelText('सहेजे गए बिल खोजें'), { target: { value: '1042' } });
    expect(await screen.findAllByText(/कच्चा · गोदाम पर्ची/)).toHaveLength(1);
    expect(screen.getAllByText(/पक्का/).length).toBeGreaterThan(0);
  });

  it('legacy EB1045 (saved before the feature, no kind): typed number finds it, servant confirm asked inline, पक्का opens linked', async () => {
    // Pre-feature record as stored by the old app: no kind / warehouse fields at all.
    store.set('eb_history_v1', JSON.stringify([{
      number: 1045, createdAt: '2026-12-27T09:00:00.000Z', savedAt: '2026-12-27T09:00:00.000Z',
      status: 'printed', customerName: 'Old Customer', lines: [{ ...swLine, qty: 2 }], discountPaise: 0,
    }]));
    await renderApp();
    fireEvent.click(screen.getByText(/पक्का बिल बनाएँ \(कच्चा नंबर डालें\)/));
    fireEvent.change(screen.getByLabelText('कच्चा बिल नंबर'), { target: { value: '1045' } });
    fireEvent.click(screen.getByText(/खोजें → पक्का शुरू करें/));
    // No "not found" path: the legacy-source servant confirm fires (stubbed true), then पक्का opens.
    await screen.findByRole('heading', { name: /बिल #EB1045 · पक्का बिल/ });
    expect(vi.mocked(window.confirm).mock.calls.flat().join(' ')).toMatch(/पुराना सेव बिल मिला/);
    expect(screen.getByText(/कच्चा बिल #EB1045 से लिंक/)).toBeTruthy();
    expect((screen.getByPlaceholderText(/ग्राहक का नाम \(ज़रूरी नहीं/) as HTMLInputElement).value).toBe('Old Customer');
    // The legacy source recorded the servant confirmation so saving the पक्का passes the gate.
    const legacy = savedBills().find((b) => b.number === 1045)!;
    expect(legacy.servantReturnedAt).toBeTruthy();
    expect(legacy.warehouseState).toBe('returned');
  });
});
