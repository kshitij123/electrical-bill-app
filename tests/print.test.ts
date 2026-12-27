import { describe, expect, it } from 'vitest';
import { buildReceipt } from '../src/core/print';
import { DEFAULT_SELLER_NAME, defaultSettings, emptyBill, type Bill, type Settings } from '../src/core/types';

const line = { itemId: 'sw1', name: 'Switch 16A', brand: 'Anchor', model: '16A', unit: 'pc', ratePaise: 14500, qty: 2 };

const baseBill = (patch: Partial<Bill> = {}): Bill => ({
  ...emptyBill(1042, '2026-12-27T10:00:00.000Z'),
  lines: [{ ...line }],
  ...patch,
});

const settings = (patch: Partial<Settings> = {}): Settings => ({ ...defaultSettings, ...patch });

describe('buildReceipt seller line (Rajasthan Electricals by default)', () => {
  it('prefers the bill snapshot over settings', () => {
    const r = buildReceipt(baseBill({ sellerName: 'Snapshot Seller' }), settings({ sellerName: 'Settings Seller', shopName: 'Shop' }));
    expect(r.sellerLine).toBe('Snapshot Seller');
    expect(r.shopName).toBe('Snapshot Seller');
  });

  it('falls back bill → settings.sellerName → settings.shopName → default', () => {
    expect(buildReceipt(baseBill({ sellerName: '  ' }), settings({ sellerName: 'Settings Seller' })).sellerLine).toBe('Settings Seller');
    expect(buildReceipt(baseBill({ sellerName: '' }), settings({ sellerName: '', shopName: 'My Shop' })).sellerLine).toBe('My Shop');
    expect(buildReceipt(baseBill({ sellerName: '' }), settings({ sellerName: '', shopName: '' })).sellerLine).toBe(DEFAULT_SELLER_NAME);
    expect(buildReceipt(baseBill(), settings()).sellerLine).toBe(DEFAULT_SELLER_NAME);
  });
});

describe('buildReceipt customer line', () => {
  it('name only, phone only, both, neither', () => {
    expect(buildReceipt(baseBill({ customerName: 'Ramesh' }), settings()).customerLine).toBe('ग्राहक: Ramesh');
    expect(buildReceipt(baseBill({ customerPhone: '9812345678' }), settings()).customerLine).toBe('ग्राहक: 9812345678');
    expect(buildReceipt(baseBill({ customerName: 'Ramesh', customerPhone: '9812345678' }), settings()).customerLine).toBe('ग्राहक: Ramesh · 9812345678');
    expect(buildReceipt(baseBill({ customerName: '  ', customerPhone: '' }), settings()).customerLine).toBeUndefined();
  });
});

describe('buildReceipt lines, tax label and footer', () => {
  it('line label/detail/amount from the bill snapshot', () => {
    const r = buildReceipt(baseBill(), settings());
    expect(r.lines[0]).toMatchObject({ label: 'Anchor Switch 16A (16A)', detail: '2 pc x 145.00', amountPaise: 29000 });
  });

  it('omits model parentheses when the line has no model', () => {
    const r = buildReceipt(baseBill({ lines: [{ ...line, model: '' }] }), settings());
    expect(r.lines[0].label).toBe('Anchor Switch 16A');
  });

  it('tax label reflects percent and inclusive/exclusive; 0% still labelled Tax', () => {
    expect(buildReceipt(baseBill(), settings({ taxPercent: 18, taxInclusive: true })).taxLabel).toBe('कर 18% (सहित)');
    expect(buildReceipt(baseBill(), settings({ taxPercent: 5, taxInclusive: false })).taxLabel).toBe('कर 5%');
    expect(buildReceipt(baseBill(), settings({ taxPercent: 0 })).taxLabel).toBe('कर');
  });

  it('phone line joins phone and GSTIN, omitting blanks', () => {
    expect(buildReceipt(baseBill(), settings({ phone: '999', gstin: '08ABCDE1234F1Z5' })).phoneLine).toBe('फ़ोन: 999  GSTIN: 08ABCDE1234F1Z5');
    expect(buildReceipt(baseBill(), settings({ phone: '', gstin: '' })).phoneLine).toBe('');
  });

  it('footer falls back when blank', () => {
    expect(buildReceipt(baseBill(), settings({ footerNote: '' })).footer).toBe('धन्यवाद!');
    expect(buildReceipt(baseBill(), settings({ footerNote: 'Visit again' })).footer).toBe('Visit again');
  });

  it('bill label uses prefix + number and carries discount/totals through', () => {
    const r = buildReceipt(baseBill({ discountPaise: 1000 }), settings({ billPrefix: 'EB', taxPercent: 0 }));
    expect(r.billLabel).toBe('बिल #EB1042');
    expect(r.discountPaise).toBe(1000);
    expect(r.totalPaise).toBe(28000);
    expect(r.totalInWords).toBe('Two Hundred Eighty');
    expect(r.dateLabel).toContain('27');
  });
});
