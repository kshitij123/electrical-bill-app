// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VoiceConfirmPanel from '../src/components/VoiceConfirmPanel';
import InventoryEditor from '../src/components/InventoryEditor';
import { addItem } from '../src/core/bill';
import { emptyBill, type Item } from '../src/core/types';
import { validateVoiceParse, extractSpokenRatePaise } from '../src/voice/types';
import { validateInventory, isValidItem } from '../src/data/storage';

afterEach(() => cleanup());

// Inventory now carries NO price: the shopkeeper speaks it at billing time.
const batten: Item = { id: 'bh1', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten holder'], unit: 'pc', active: true };
const priced: Item = { ...batten, id: 'sw1', name: 'Switch 16A', pricePaise: 14500 };

describe('spoken rate extraction', () => {
  it('regression: "230 per piece" in speech becomes ratePaise 23000', () => {
    expect(extractSpokenRatePaise('add 2 pc of Anchor Batten Holder for Tube and 230 per piece')).toBe(23000);
    expect(extractSpokenRatePaise('2 batten holder 230 rupaye per piece')).toBe(23000);
    expect(extractSpokenRatePaise('switch at ₹145 each')).toBe(14500);
  });

  it('quantity alone is never mistaken for a rate', () => {
    expect(extractSpokenRatePaise('2 pc Anchor switch')).toBeUndefined();
    expect(extractSpokenRatePaise('switch do 9812345678')).toBeUndefined();
  });

  it('LLM-provided ratePaise survives validation; bogus rates are dropped', () => {
    const ok = validateVoiceParse('2 pc batten holder 230 per piece', {
      lines: [{ itemId: 'bh1', quantity: 2, spokenText: 'Anchor Batten Holder for Tube', confidence: 0.9, ratePaise: 23000 }],
    }, [batten]);
    expect(ok.lines[0].ratePaise).toBe(23000);

    const bogus = validateVoiceParse('2 pc batten holder', {
      lines: [{ itemId: 'bh1', quantity: 2, spokenText: 'Anchor Batten Holder for Tube', confidence: 0.9, ratePaise: -50 }],
    }, [batten]);
    expect(bogus.lines[0].ratePaise).toBeUndefined();
  });

  it('regression: rate is rescued from spokenText when the LLM omits it', () => {
    const r = validateVoiceParse('add 2 pc of Anchor Batten Holder for Tube and 230 per piece', {
      lines: [{ itemId: 'bh1', quantity: 2, spokenText: 'Anchor Batten Holder for Tube 2 pc 230 per piece', confidence: 0.9 }],
    }, [batten]);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].ratePaise).toBe(23000);
    expect(r.lines[0].quantity).toBe(2);
  });
});

describe('addItem with spoken rate', () => {
  it('item without inventory price + spoken rate → bill line at the spoken rate', () => {
    const b = addItem(emptyBill(1, '2026-12-27T10:00:00Z', {}, 'kaccha'), batten, 23000);
    expect(b.lines[0]).toMatchObject({ itemId: 'bh1', ratePaise: 23000, qty: 1 });
  });

  it('item without any price and no spoken rate → rate 0 (to be filled on the bill), never invented', () => {
    const b = addItem(emptyBill(1, '2026-12-27T10:00:00Z', {}, 'kaccha'), batten);
    expect(b.lines[0].ratePaise).toBe(0);
  });

  it('same item at two spoken rates stays two lines; same rate merges quantity', () => {
    let b = addItem(emptyBill(1, '2026-12-27T10:00:00Z', {}, 'kaccha'), batten, 23000);
    b = addItem(b, batten, 25000);
    expect(b.lines).toHaveLength(2);
    b = addItem(b, batten, 23000);
    expect(b.lines).toHaveLength(2);
    expect(b.lines.find((l) => l.ratePaise === 23000)?.qty).toBe(2);
  });

  it('legacy priced item still defaults to its inventory price when no rate is spoken', () => {
    const b = addItem(emptyBill(1, '2026-12-27T10:00:00Z', {}, 'kaccha'), priced);
    expect(b.lines[0].ratePaise).toBe(14500);
  });
});

describe('VoiceConfirmPanel spoken rate', () => {
  const result = {
    transcript: 'add 2 pc of Anchor Batten Holder for Tube and 230 per piece',
    customerName: null, customerPhone: null, referenceBillNumber: null,
    lines: [{ itemId: 'bh1', quantity: 2, spokenText: 'Anchor Batten Holder for Tube 230 per piece', confidence: 0.95, ratePaise: 23000, candidates: [] }],
    unmatched: [],
  };

  it('regression: confirm panel shows the SPOKEN rate (₹230, total ₹460) for a priceless inventory item — not an inventory price', () => {
    render(<VoiceConfirmPanel result={result} items={[batten]} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect((screen.getByLabelText('दर ₹ प्रति नग') as HTMLInputElement).value).toBe('230');
    expect(screen.getByText(/₹460\.00/)).toBeTruthy();
  });

  it('edited rate is what gets confirmed onto the bill', () => {
    const onConfirm = vi.fn();
    render(<VoiceConfirmPanel result={result} items={[batten]} onConfirm={onConfirm} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('दर ₹ प्रति नग'), { target: { value: '250' } });
    fireEvent.click(screen.getByText(/1 सामान बिल में जोड़ें/));
    expect(onConfirm).toHaveBeenCalledWith(
      [{ item: batten, qty: 2, ratePaise: 25000, rateSpoken: true }],
      { customerName: '', customerPhone: '', referenceBillNumber: '' },
    );
  });
});

describe('inventory without price', () => {
  it('editor has no price field and saves an item with name only', () => {
    const onChange = vi.fn();
    render(<InventoryEditor items={[]} onChange={onChange} onImportRaw={() => 0} />);
    expect(screen.queryByLabelText(/कीमत/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/नाम \*/), { target: { value: 'Batten Holder for Tube' } });
    fireEvent.change(screen.getByLabelText(/ब्रांड/), { target: { value: 'Anchor' } });
    fireEvent.click(screen.getByText('सामान सेव करें'));
    const saved = (onChange.mock.calls[0][0] as Item[])[0];
    expect(saved.name).toBe('Batten Holder for Tube');
    expect(saved.pricePaise).toBeUndefined();
  });

  it('storage accepts priceless items and still rejects a present-but-invalid price', () => {
    expect(isValidItem(batten)).toBe(true);
    expect(validateInventory([batten])).toHaveLength(1);
    expect(isValidItem({ ...batten, pricePaise: NaN })).toBe(false);
    expect(isValidItem({ ...batten, pricePaise: 8500 })).toBe(true); // legacy priced items still load…
    expect(validateInventory([{ ...batten, pricePaise: 8500 }])[0].pricePaise).toBeUndefined(); // …but their price is stripped into the priceless model
  });
});
