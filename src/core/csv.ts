import { nameMatchScore, normalizeName, normalizePhone } from './customers';
import { computeDayBook } from './daybook';
import { buildGstRegister } from './gst';
import { ageingForLedger, computeLedger, computeSupplierLedger, billAmountPaise, billDateISO } from './ledger';
import { formatAmount } from './money';
import { isPakka } from './types';
import type { Bill, Customer, Expense, Item, Payment, Purchase, SalesReturn, Settings, Supplier, SupplierPayment } from './types';

/** Minimal CSV parser: quoted fields, escaped quotes, BOM tolerant. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  return rows;
}

export function toCsv(rows: string[][]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}

const rupees = (paise: number) => formatAmount(paise);
const amt = (paise: number) => rupees(paise);

export interface OpeningImportResult {
  customers: Customer[];
  suppliers: Supplier[];
  stockUpdates: Array<{ itemId: string; openingStockQty: number }>;
  skipped: Array<{ row: number; reason: string }>;
}

const headerIdx = (headers: string[], ...names: string[]): number =>
  headers.findIndex((h) => names.some((n) => normalizeName(h).replace(/\s+/g, '').includes(n.replace(/\s+/g, ''))));

/**
 * Parse a Bizi/Excel-style party+stock CSV. Flexible headers (party name, phone, balance/amount,
 * dr/cr, customer/supplier type, credit days, state, gstin). Balance >0 with Dr = receivable (customer owes us /
 * supplier advance), Cr = payable. Sign convention documented in Settings/help text.
 */
export function parseOpeningCsv(text: string, existingCustomers: Customer[], existingSuppliers: Supplier[], items: Item[], now = new Date()): OpeningImportResult {
  const rows = parseCsv(text);
  const out: OpeningImportResult = { customers: [], suppliers: [], stockUpdates: [], skipped: [] };
  if (rows.length < 2) return { ...out, skipped: [{ row: 1, reason: 'फ़ाइल में कम से कम शीर्षक + एक पंक्ति चाहिए।' }] };
  const headers = rows[0].map((h) => h.trim());
  const iName = headerIdx(headers, 'party name', 'party', 'name', 'customer', 'supplier', 'ग्राहक', 'पार्टी');
  const iType = headerIdx(headers, 'type', 'kind', 'प्रकार', 'customer/supplier');
  const iPhone = headerIdx(headers, 'phone', 'mobile', 'फ़ोन', 'contact');
  const iBal = headerIdx(headers, 'balance', 'opening', 'amount', 'बाकी', 'रकम', 'outstanding');
  const iDrCr = headerIdx(headers, 'dr/cr', 'drcr', 'type of balance', 'debit/credit', 'dr', 'cr');
  const iDays = headerIdx(headers, 'credit days', 'days', 'muddat', 'दिन');
  const iState = headerIdx(headers, 'state', 'राज्य');
  const iGstin = headerIdx(headers, 'gstin', 'gst');
  const iQty = headerIdx(headers, 'stock', 'qty', 'quantity', 'मात्रा');
  const iItem = headerIdx(headers, 'item', 'सामान', 'product');
  const stamp = now.toISOString();
  let custNew = 0; let suppNew = 0;

  rows.slice(1).forEach((cells, idx) => {
    const rowNo = idx + 2;
    const get = (i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '');
    const itemName = iItem >= 0 ? get(iItem) : '';
    const qtyRaw = iQty >= 0 ? parseFloat(get(iQty).replace(/,/g, '')) : NaN;
    if (itemName && Number.isFinite(qtyRaw) && iName < 0 || (itemName && iBal < 0 && Number.isFinite(qtyRaw) && !get(iName))) {
      const item = items;
      const best = item.map((it) => ({ it, s: nameMatchScore(itemName, `${it.brand} ${it.name} ${it.model}`) })).sort((a, b) => b.s - a.s)[0];
      if (best && best.s >= 40) out.stockUpdates.push({ itemId: best.it.id, openingStockQty: Math.floor(qtyRaw) });
      else out.skipped.push({ row: rowNo, reason: `सामान नहीं मिला: ${itemName}` });
      return;
    }
    const name = get(iName);
    if (!name) { out.skipped.push({ row: rowNo, reason: 'नाम खाली है।' }); return; }
    const balRupees = iBal >= 0 ? parseFloat(get(iBal).replace(/[₹,\s]/g, '')) : NaN;
    const drCr = get(iDrCr).toLowerCase();
    const isSupplier = /supplier|सप्लायर|khari|purchase|dena|लेना/.test(get(iType).toLowerCase()) || /\bsupplier\b/.test(name.toLowerCase());
    const phone = normalizePhone(get(iPhone));
    const creditDays = iDays >= 0 ? parseInt(get(iDays), 10) : NaN;
    // Dr = receivable (customer owes us). Cr = payable. For suppliers stored signed from OUR perspective too:
    // + = supplier owes us (advance), − = we owe supplier. So supplier Cr flips sign.
    let openingPaise = 0;
    if (Number.isFinite(balRupees) && balRupees !== 0) {
      const magnitude = Math.abs(Math.round(balRupees * 100));
      const isCr = /\bcr\b|credit|जमा|देना/.test(drCr);
      openingPaise = isCr ? -magnitude : magnitude;
      if (isSupplier) openingPaise = -openingPaise;
    }
    // A ₹0 row for a party we don't already know would create a ghost khata
    // (₹0 bought / ₹0 paid) — skip it; known parties keep their stored opening.
    if (openingPaise === 0) {
      const known = isSupplier
        ? existingSuppliers.some((s) => (phone && s.phone === phone) || nameMatchScore(name, s.name) >= 80)
        : existingCustomers.some((c) => (phone && normalizePhone(c.phone) === phone) || nameMatchScore(name, c.name) >= 80);
      if (!known) { out.skipped.push({ row: rowNo, reason: 'बाकी ₹0 है — खाता नहीं बनाया।' }); return; }
    }
    const base = {
      name, phone, aliases: [] as string[],
      gstin: iGstin >= 0 && get(iGstin) ? get(iGstin) : undefined,
      state: iState >= 0 && get(iState) ? get(iState) : undefined,
      creditDays: Number.isFinite(creditDays) ? creditDays : undefined,
      openingPaise, openingDate: stamp, createdAt: stamp, updatedAt: stamp,
    };
    if (isSupplier) {
      const existing = existingSuppliers.find((s) => (phone && s.phone === phone) || nameMatchScore(name, s.name) >= 80);
      if (existing) out.suppliers.push({ ...base, id: existing.id, aliases: existing.aliases, createdAt: existing.createdAt, openingPaise: openingPaise || existing.openingPaise || 0 });
      else out.suppliers.push({ ...base, id: `SUP-${stamp.replace(/[^0-9A-Za-z]/g, '')}-${++suppNew}` });
    } else {
      const existing = existingCustomers.find((c) => (phone && normalizePhone(c.phone) === phone) || nameMatchScore(name, c.name) >= 80);
      if (existing) out.customers.push({ ...base, id: existing.id, aliases: existing.aliases, createdAt: existing.createdAt, openingPaise: openingPaise || existing.openingPaise || 0 });
      else out.customers.push({ ...base, id: `CUST-IMP-${stamp.replace(/[^0-9A-Za-z]/g, '')}-${++custNew}` });
    }
  });
  return out;
}

// --- Export pack ---------------------------------------------------------------

export function partyLedgerCsv(customers: Customer[], suppliers: Supplier[], bills: Bill[], payments: Payment[], supplierPayments: SupplierPayment[], purchases: Purchase[], returns: SalesReturn[], settings: Settings): string {
  const rows: string[][] = [['प्रकार', 'नाम', 'फ़ोन', 'कुल खरीदा ₹', 'कुल जमा ₹', 'बाकी ₹', 'एडवांस ₹', 'GSTIN', 'राज्य']];
  for (const c of customers) {
    const l = computeLedger(c, bills, payments, settings, returns);
    if (l.totalBoughtPaise === 0 && l.totalPaidPaise === 0) continue; // ghost master — no hisab to export
    rows.push(['ग्राहक', c.name, c.phone, amt(l.totalBoughtPaise), amt(l.totalPaidPaise), amt(l.duePaise), amt(l.advancePaise), c.gstin ?? '', c.state ?? '']);
  }
  for (const s of suppliers) {
    const l = computeSupplierLedger(s, purchases, supplierPayments);
    if (l.totalBoughtPaise === 0 && l.totalPaidPaise === 0) continue;
    rows.push(['सप्लायर', s.name, s.phone, amt(l.totalBoughtPaise), amt(l.totalPaidPaise), amt(l.duePaise), amt(l.advancePaise), s.gstin ?? '', s.state ?? '']);
  }
  return toCsv(rows);
}

export function salesRegisterCsv(bills: Bill[], customers: Customer[], settings: Settings): string {
  const rows: string[][] = [['बिल #', 'तारीख़', 'ग्राहक', 'कर योग्य ₹', 'CGST ₹', 'SGST ₹', 'IGST ₹', 'कुल ₹', 'देय तिथि']];
  for (const r of buildGstRegister(bills, customers, settings)) {
    rows.push([String(r.billNumber), new Date(r.dateISO).toLocaleDateString('en-IN'), r.customerName, amt(r.taxablePaise), amt(r.cgstPaise), amt(r.sgstPaise), amt(r.igstPaise), amt(r.totalPaise), '']);
  }
  void isPakka; void billAmountPaise; void billDateISO;
  return toCsv(rows);
}

export function dayBookCsv(dateISO: string, data: { bills: Bill[]; payments: Payment[]; supplierPayments: SupplierPayment[]; purchases: Purchase[]; returns: SalesReturn[]; expenses: Expense[] }, settings: Settings): string {
  const d = computeDayBook(dateISO, data, settings);
  return toCsv([
    ['तारीख़', d.dateISO],
    ['सुबह कैश ₹', amt(d.openingCashPaise)],
    ['वसूली (ग्राहक जमा) ₹', amt(d.collectionsInPaise)],
    ['सप्लायर पेमेंट ₹', amt(d.supplierPaidPaise)],
    ['निकासी/खर्च ₹', amt(d.expensesPaise)],
    ['शाम कैश ₹', amt(d.closingCashPaise)],
    ['बिक्री (उधारी सहित) ₹', amt(d.salesPaise)],
    ['वापसी ₹', amt(d.returnsPaise)],
    ['खरीद (उधारी) ₹', amt(d.purchasesPaise)],
  ]);
}

export function ageingCsv(customers: Customer[], bills: Bill[], payments: Payment[], returns: SalesReturn[], settings: Settings, now = new Date()): string {
  const rows: string[][] = [['ग्राहक', 'फ़ोन', 'बाकी नहीं ₹', '0-30 दिन ₹', '31-60 दिन ₹', '61-90 दिन ₹', '90+ दिन ₹', 'कुल बाकी ₹']];
  for (const c of customers) {
    const a = ageingForLedger(computeLedger(c, bills, payments, settings, returns), settings, now);
    if (!a.totalPaise) continue;
    rows.push([c.name, c.phone, amt(a.notDuePaise), amt(a.d0_30Paise), amt(a.d31_60Paise), amt(a.d61_90Paise), amt(a.d90plusPaise), amt(a.totalPaise)]);
  }
  return toCsv(rows);
}
