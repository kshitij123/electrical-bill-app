import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SELLER_NAME, defaultSettings, type Item } from '../src/core/types';
import {
  deleteBill, deleteBillWithCascade, isValidItem, loadDraft, loadHistory, loadInventory, loadNextBillNumber, loadPayments, loadReturns, normalizeBill,
  loadSettings, saveHistory, saveNextBillNumber, savePayments, saveReturns, saveSettings, storageKeys, validateInventory,
} from '../src/data/storage';

const item: Item = { id: 'a', name: 'Switch', brand: 'Anchor', category: 'Switch', model: '16A', aliases: ['sw'], pricePaise: 100, unit: 'pc', active: true };

function stubStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
  });
  return map;
}

beforeEach(() => stubStorage());
afterEach(() => vi.unstubAllGlobals());

describe('settings persistence', () => {
  it('fresh device gets defaults incl. Rajasthan Electricals seller', () => {
    const s = loadSettings();
    expect(s.sellerName).toBe(DEFAULT_SELLER_NAME);
    expect(s.shopName).toBe(DEFAULT_SELLER_NAME);
    expect(s.taxPercent).toBe(defaultSettings.taxPercent);
  });

  it('stored blank seller falls back to the default', () => {
    localStorage.setItem(storageKeys.settings, JSON.stringify({ sellerName: '  ', shopName: 'X' }));
    expect(loadSettings().sellerName).toBe(DEFAULT_SELLER_NAME);
    expect(loadSettings().shopName).toBe('X');
  });

  it('migrates legacy English defaults to Hindi (seller, shop, footer)', () => {
    localStorage.setItem(storageKeys.settings, JSON.stringify({
      sellerName: 'Rajasthan Electricals', shopName: 'Rajasthan Electricals', footerNote: 'Thank you! Visit again',
    }));
    const s = loadSettings();
    expect(s.sellerName).toBe('राजस्थान इलेक्ट्रिकल्स');
    expect(s.shopName).toBe('राजस्थान इलेक्ट्रिकल्स');
    expect(s.footerNote).toBe('धन्यवाद! फिर पधारें');
    // …but a custom shop/seller name is never overwritten
    localStorage.setItem(storageKeys.settings, JSON.stringify({ sellerName: 'Custom Seller', shopName: 'Custom Shop', footerNote: 'Custom' }));
    expect(loadSettings()).toMatchObject({ sellerName: 'Custom Seller', shopName: 'Custom Shop', footerNote: 'Custom' });
  });

  it('round-trips and merges over defaults for missing keys', () => {
    saveSettings({ ...defaultSettings, shopName: 'New Shop', taxPercent: 5 });
    const s = loadSettings();
    expect(s.shopName).toBe('New Shop');
    expect(s.taxPercent).toBe(5);
    expect(s.billPrefix).toBe(defaultSettings.billPrefix);
  });

  it('corrupt JSON in storage yields defaults, not a crash', () => {
    localStorage.setItem(storageKeys.settings, '{not json');
    expect(loadSettings().shopName).toBe(defaultSettings.shopName);
  });
});

describe('validateInventory / isValidItem', () => {
  it('normalizes missing model/unit/aliases and defaults active=true', () => {
    const [v] = validateInventory([{ id: 'x', name: 'N', brand: 'B', category: 'C', pricePaise: 50 }]);
    expect(v).toMatchObject({ model: '', unit: 'pc', aliases: [], active: true });
  });

  it('filters non-string aliases and preserves explicit active=false', () => {
    const [v] = validateInventory([{ ...item, aliases: ['ok', 7, null], active: false }]);
    expect(v.aliases).toEqual(['ok']);
    expect(v.active).toBe(false);
  });

  it('rejects rows with missing fields or non-finite prices', () => {
    expect(isValidItem({ ...item, pricePaise: NaN })).toBe(false);
    expect(isValidItem({ ...item, pricePaise: Infinity })).toBe(false);
    expect(isValidItem({ ...item, id: 3 })).toBe(false);
    expect(validateInventory([null, 'x', 42, { id: 'y' }])).toEqual([]);
    expect(validateInventory(undefined)).toEqual([]);
  });
});

describe('loadInventory', () => {
  it('serves the localStorage cache without fetching', async () => {
    localStorage.setItem(storageKeys.inventory, JSON.stringify([item]));
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(loadInventory()).resolves.toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches and caches /inventory.json on a cold device', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([item, { bad: true }]), { status: 200 })));
    await expect(loadInventory()).resolves.toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(storageKeys.inventory)!)).toHaveLength(1);
  });

  it('invalid cache falls through to fetch; fetch failure yields []', async () => {
    localStorage.setItem(storageKeys.inventory, JSON.stringify([{ bad: true }]));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(loadInventory()).resolves.toEqual([]);
  });

  it('non-ok fetch yields []', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    await expect(loadInventory()).resolves.toEqual([]);
  });
});

describe('bill number, draft and history storage', () => {
  it('next bill number defaults to 1042 and round-trips', () => {
    expect(loadNextBillNumber()).toBe(1042);
    saveNextBillNumber(2000);
    expect(loadNextBillNumber()).toBe(2000);
  });

  it('fresh draft uses the next number, default seller and blank customer', () => {
    saveNextBillNumber(1050);
    const d = loadDraft();
    expect(d.number).toBe(1050);
    expect(d.sellerName).toBe(DEFAULT_SELLER_NAME);
    expect(d.customerName).toBe('');
    expect(d.id).toBeUndefined();
  });

  it('a stored draft keeps lines/customer but loses saved-bill identity', () => {
    localStorage.setItem(storageKeys.draft, JSON.stringify({
      id: 'EB-9-x', number: 9, createdAt: '2026-12-27T10:00:00.000Z', savedAt: '2026-12-27T10:05:00.000Z',
      status: 'printed', customerName: 'Ramesh', sellerName: 'Rajasthan Electricals',
      lines: [{ itemId: 'a', name: 'Switch', brand: 'Anchor', model: '', unit: 'pc', ratePaise: 100, qty: 2 }],
      discountPaise: 0,
    }));
    const d = loadDraft();
    expect(d.customerName).toBe('Ramesh');
    expect(d.lines).toHaveLength(1);
    expect(d.id).toBeUndefined();
    expect(d.savedAt).toBeUndefined();
    expect(d.status).toBeUndefined();
  });

  it('corrupt draft or history yields a fresh draft / empty history', () => {
    localStorage.setItem(storageKeys.draft, '!!');
    localStorage.setItem(storageKeys.history, '!!');
    expect(loadDraft().lines).toEqual([]);
    expect(loadHistory()).toEqual([]);
  });

  it('saveHistory reports quota failure as false', () => {
    expect(saveHistory([])).toBe(true);
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => undefined,
    });
    expect(saveHistory([])).toBe(false);
  });

  it('deleteBill removes only the matching bill', () => {
    const mk = (number: number) => ({
      number, createdAt: '2026-12-27T10:00:00.000Z', lines: [], discountPaise: 0,
    });
    const b1 = normalizeBill(mk(1))!;
    const b2 = normalizeBill(mk(2))!;
    const res = deleteBill([b1, b2], b1.id!);
    expect(res.ok).toBe(true);
    expect(res.history.map((b) => b.number)).toEqual([2]);
    expect(loadHistory().map((b) => b.number)).toEqual([2]);
  });

  it('deleteBillWithCascade persists bill removal + वापसी removal + payment unlink', () => {
    stubStorage();
    const mk = (number: number, extra: object = {}) => normalizeBill({
      number, createdAt: '2026-12-27T10:00:00.000Z', lines: [], discountPaise: 0, ...extra,
    })!;
    const kaccha = mk(1042, { id: 'K1', kind: 'kaccha', warehouseState: 'completed', servantReturnedAt: '2026-12-27T11:00:00.000Z', pakkaBillId: 'P1' });
    const pakka = mk(1042, { id: 'P1', kind: 'pakka', sourceBillId: 'K1', sourceBillNumber: 1042 });
    const payments = [{
      id: 'pay1', customerId: 'c1', amountPaise: 5000, date: '2026-12-28T10:00:00.000Z', method: 'cash' as const,
      billId: 'P1', source: 'manual' as const, createdAt: '2026-12-28T10:00:00.000Z', updatedAt: '2026-12-28T10:00:00.000Z',
    }];
    const returns = [{
      id: 'ret1', customerId: 'c1', billId: 'P1', billNumber: 1042, date: '2026-12-28T10:00:00.000Z',
      lines: [{ itemId: 'sw1', name: 'Switch', brand: 'Anchor', model: '', unit: 'pc', ratePaise: 100, qty: 1 }],
      amountPaise: 100, createdAt: '2026-12-28T10:00:00.000Z',
    }];
    saveHistory([pakka, kaccha]); savePayments(payments); saveReturns(returns);

    const res = deleteBillWithCascade({ bills: [pakka, kaccha], payments, returns }, 'P1');
    expect(res.ok).toBe(true);
    expect(loadHistory().map((b) => b.id)).toEqual(['K1']);
    expect(loadHistory()[0]).toMatchObject({ pakkaBillId: undefined, warehouseState: 'returned' });
    expect(loadReturns()).toEqual([]);
    expect(loadPayments()).toHaveLength(1);
    expect(loadPayments()[0].billId).toBeUndefined();
  });
});
