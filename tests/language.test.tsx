// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { loadLang, saveLang, tr } from '../src/lang';
import { buildReceipt } from '../src/core/print';
import { answerQuery } from '../src/core/chat';
import { emptyBill } from '../src/core/types';
import type { Item, Settings } from '../src/core/types';

const items: Item[] = [
  { id: 'sw1', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: [], pricePaise: 14500, unit: 'pc', active: true },
];

const settings = {
  shopName: 'राजस्थान इलेक्ट्रिकल्स', sellerName: 'राजस्थान इलेक्ट्रिकल्स', address: '', phone: '98290',
  gstin: '', billPrefix: 'EB', taxPercent: 18, taxInclusive: false, footerNote: '',
  voiceEnabled: false, chatEnabled: false, sttMode: 'translit', reasoningModel: '', overdueDays: 30, defaultCreditDays: 30,
} as Settings;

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
      ? new Response(JSON.stringify(items), { status: 200 })
      : new Response('{}', { status: 404 })));
  vi.stubGlobal('print', vi.fn());
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('tr / language persistence', () => {
  it('Hindi returns the string unchanged; English returns the exact translation', () => {
    expect(tr('hi', 'सहेजे गए बिल')).toBe('सहेजे गए बिल');
    expect(tr('en', 'सहेजे गए बिल')).toBe('Saved Bills');
    expect(tr('en', 'कुल:')).toBe('Total:');
  });

  it('English phrase fallback covers dynamic (interpolated) strings', () => {
    expect(tr('en', 'बिल #1042')).toBe('Bill #1042');
    expect(tr('en', `कुल बिक्री ₹100 — 2 items, 1 बिल`)).toContain('Total sales');
  });

  it('loadLang defaults to Hindi, honours stored en, and saveLang persists', () => {
    expect(loadLang()).toBe('hi');
    saveLang('en');
    expect(store.get('eb:lang')).toBe('en');
    expect(loadLang()).toBe('en');
    store.set('eb:lang', 'klingon');
    expect(loadLang()).toBe('hi');
  });
});

describe('receipt + chat in English (item names stay English)', () => {
  const bill = {
    ...emptyBill(1042), kind: 'pakka' as const, customerName: 'Ramesh Kumar',
    lines: [{ itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', category: 'Switch', unit: 'pc', ratePaise: 14500, qty: 2 }],
  };

  it('buildReceipt en: labels translated, item label untouched', () => {
    const r = buildReceipt(bill, settings, 'en');
    expect(r.billLabel).toBe('Bill #EB1042');
    expect(r.kindLabel).toBe('Pakka Bill');
    expect(r.customerLine).toBe('Customer: Ramesh Kumar');
    expect(r.lines[0].label).toBe('Anchor Switch 16A (16A)');
    const hi = buildReceipt(bill, settings);
    expect(hi.billLabel).toBe('बिल #EB1042');
    expect(hi.lines[0].label).toBe('Anchor Switch 16A (16A)');
  });

  it('answerQuery en: period label and headline in English', () => {
    const a = answerQuery(
      { intent: 'sales', period: 'today' },
      { bills: [], customers: [], payments: [], items: [] },
      settings, new Date(), 'en',
    );
    expect(a.periodLabel).toBe('Today');
    expect(a.headline).toContain('Total sales');
    expect(a.headline).not.toMatch(/[\u0900-\u097F]/);
  });
});

describe('App language switcher (top bar)', () => {
  it('defaults to Hindi, switches the whole UI to English, item names unchanged, and persists', async () => {
    render(<App />);
    await screen.findByText(/Anchor Switch 16A/);
    expect(screen.getByRole('button', { name: 'सहेजे गए बिल' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    // UI chrome is English now …
    expect(screen.getByRole('button', { name: 'Saved Bills' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Khata (Credit)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Bill #EB1042/ })).toBeTruthy();
    // … but item names stay exactly as in inventory (English)
    expect(screen.getByText(/Anchor Switch 16A/)).toBeTruthy();
    expect(store.get('eb:lang')).toBe('en');

    // switching back restores the original Hindi look
    fireEvent.click(screen.getByRole('button', { name: 'हिंदी' }));
    expect(screen.getByRole('button', { name: 'सहेजे गए बिल' })).toBeTruthy();
    expect(store.get('eb:lang')).toBe('hi');
  });

  it('a stored English preference is honoured on load', async () => {
    store.set('eb:lang', 'en');
    render(<App />);
    await screen.findByText(/Anchor Switch 16A/);
    expect(screen.getByRole('button', { name: 'Saved Bills' })).toBeTruthy();
    expect(screen.getAllByText(/Add \+/).length).toBeGreaterThan(0);
  });
});
