// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InventoryEditor from '../src/components/InventoryEditor';
import QtyStepper from '../src/components/QtyStepper';
import ReceiptPreview from '../src/components/ReceiptPreview';
import SettingsForm from '../src/components/SettingsForm';
import VoiceBar from '../src/components/VoiceBar';
import VoiceConfirmPanel from '../src/components/VoiceConfirmPanel';
import { buildReceipt } from '../src/core/print';
import { defaultSettings, emptyBill, type Item } from '../src/core/types';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const sw: Item = { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true };
const tl: Item = { id: 'tl1', name: 'Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: [], pricePaise: 31000, unit: 'pc', active: true };

describe('QtyStepper', () => {
  it('shows qty, + increments, − decrements, typing parses an int', () => {
    const onChange = vi.fn();
    render(<QtyStepper qty={3} onChange={onChange} />);
    expect((screen.getByRole('spinbutton', { name: 'मात्रा' }) as HTMLInputElement).value).toBe('3');
    fireEvent.click(screen.getByLabelText('मात्रा बढ़ाएँ'));
    expect(onChange).toHaveBeenLastCalledWith(4);
    fireEvent.click(screen.getByLabelText('मात्रा घटाएँ'));
    expect(onChange).toHaveBeenLastCalledWith(2);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'मात्रा' }), { target: { value: '7' } });
    expect(onChange).toHaveBeenLastCalledWith(7);
  });
});

describe('ReceiptPreview', () => {
  it('renders shop, bill label, Billed-to, lines and words', () => {
    const bill = { ...emptyBill(9, '2026-12-27T10:00:00.000Z'), customerName: 'Ramesh', lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', unit: 'pc', ratePaise: 14500, qty: 2 }] };
    render(<ReceiptPreview receipt={buildReceipt(bill, defaultSettings)} />);
    expect(screen.getByText('राजस्थान इलेक्ट्रिकल्स')).toBeTruthy();
    expect(screen.getByText(/ग्राहक: Ramesh/)).toBeTruthy();
    expect(screen.getByText(/Anchor Switch 16A/)).toBeTruthy();
    expect(screen.getByText(/Two Hundred Ninety Rupees Only/)).toBeTruthy();
  });

  it('omits Billed-to when no customer was entered', () => {
    render(<ReceiptPreview receipt={buildReceipt(emptyBill(1), defaultSettings)} />);
    expect(screen.queryByText(/ग्राहक:/)).toBeNull();
  });
});

describe('SettingsForm', () => {
  it('shows the seller field defaulting to Rajasthan Electricals and reports edits', () => {
    const onChange = vi.fn();
    render(<SettingsForm settings={defaultSettings} onChange={onChange} />);
    const seller = screen.getByPlaceholderText('राजस्थान इलेक्ट्रिकल्स');
    fireEvent.change(seller, { target: { value: 'New Seller' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sellerName: 'New Seller' }));
    expect(screen.getByText(/आज इस डिवाइस पर आवाज़ के इस्तेमाल/)).toBeTruthy();
  });
});

describe('VoiceConfirmPanel', () => {
  const result = {
    transcript: 'Ramesh ke liye switch do',
    customerName: 'Ramesh',
    customerPhone: '9812345678',
    lines: [{ itemId: 'sw1', quantity: 2, spokenText: 'switch do', confidence: 0.95, candidates: [] }],
    unmatched: [],
  };

  it('pre-fills editable customer fields from speech and returns them (trimmed) on confirm', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<VoiceConfirmPanel result={result} items={[sw, tl]} onConfirm={onConfirm} onClose={onClose} />);
    const name = screen.getByPlaceholderText('ग्राहक का नाम (ज़रूरी नहीं)');
    expect((name as HTMLInputElement).value).toBe('Ramesh');
    expect((screen.getByPlaceholderText('फ़ोन नंबर (ज़रूरी नहीं)') as HTMLInputElement).value).toBe('9812345678');
    fireEvent.change(name, { target: { value: '  Ramesh Kumar ' } });
    fireEvent.click(screen.getByText(/1 सामान बिल में जोड़ें/));
    expect(onConfirm).toHaveBeenCalledWith(
      [{ item: sw, qty: 2, ratePaise: 14500, rateSpoken: false }],
      { customerName: 'Ramesh Kumar', customerPhone: '9812345678', referenceBillNumber: '' },
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('Discard closes without confirming', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<VoiceConfirmPanel result={result} items={[sw]} onConfirm={onConfirm} onClose={onClose} />);
    fireEvent.click(screen.getByText('रद्द करें'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('unmatched lines offer did-you-mean candidates and become confirmable when picked', () => {
    const onConfirm = vi.fn();
    render(
      <VoiceConfirmPanel
        result={{ transcript: 'tubelight do', customerName: null, customerPhone: null, lines: [{ itemId: null, quantity: 2, spokenText: 'tubelight', confidence: 0.4, candidates: [] }], unmatched: [] }}
        items={[sw, tl]} onConfirm={onConfirm} onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/नहीं मिला/)).toBeTruthy();
    const addBtn = screen.getByText(/0 सामान बिल में जोड़ें/);
    expect(addBtn).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: /Philips Tube Light 20W/ }));
    fireEvent.click(screen.getByText(/1 सामान बिल में जोड़ें/));
    expect(onConfirm).toHaveBeenCalledWith([{ item: tl, qty: 2, ratePaise: 31000, rateSpoken: false }], { customerName: '', customerPhone: '', referenceBillNumber: '' });
  });
});

describe('VoiceBar', () => {
  it('typed sentence goes through the parse endpoint and surfaces the heard text', async () => {
    stubStorage();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/api/voice/parse')) {
        return new Response(JSON.stringify({ customerName: 'Ramesh', lines: [{ itemId: 'sw1', quantity: 2, spokenText: 'switch do', confidence: 0.9 }] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    const onParsed = vi.fn();
    render(<VoiceBar items={[sw]} settings={defaultSettings} onParsed={onParsed} notify={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('बोला गया वाक्य लिखें'), { target: { value: 'Ramesh ke liye switch do' } });
    fireEvent.click(screen.getByText('सामान खोजें'));
    await screen.findByText(/सुना:/);
    expect(onParsed).toHaveBeenCalledWith(expect.objectContaining({ customerName: 'Ramesh' }));
  });

  it('mic without mediaDevices notifies instead of crashing', async () => {
    const notify = vi.fn();
    render(<VoiceBar items={[sw]} settings={defaultSettings} onParsed={vi.fn()} notify={notify} />);
    fireEvent.click(screen.getByLabelText('बोलकर सामान जोड़ें'));
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/माइक्रोफ़ोन/));
  });
});

function stubStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
  });
}

describe('InventoryEditor', () => {
  it('lists items, blocks saving without a name (price is spoken at billing, not stored), then saves a new item', () => {
    const onChange = vi.fn();
    render(<InventoryEditor items={[sw]} onChange={onChange} onImportRaw={() => 0} />);
    expect(screen.getByText(/सामान सूची \(1 सामान\)/)).toBeTruthy();
    expect(screen.queryByLabelText(/कीमत/)).toBeNull();
    fireEvent.click(screen.getByText('सामान सेव करें'));
    expect(screen.getByText(/नाम ज़रूरी है/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/नाम \*/), { target: { value: 'Fan' } });
    fireEvent.click(screen.getByText('सामान सेव करें'));
    expect(onChange).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ name: 'Fan', active: true }),
    ]));
    const saved = (onChange.mock.calls.at(-1)?.[0] as Array<Record<string, unknown>>).find((i) => i.name === 'Fan');
    expect(saved?.pricePaise).toBeUndefined();
  });

  it('deactivate/activate toggles the item', () => {
    const onChange = vi.fn();
    render(<InventoryEditor items={[sw]} onChange={onChange} onImportRaw={() => 0} />);
    fireEvent.click(screen.getByText('बंद करें'));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ id: 'sw1', active: false })]);
  });
});
