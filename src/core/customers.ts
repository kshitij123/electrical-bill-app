import { isPakka } from './types';
import type { Bill, Customer, Payment, Purchase, SalesReturn, Supplier, SupplierPayment } from './types';

export const normalizeName = (s: string): string =>
  s.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();

export const normalizePhone = (s: string | undefined): string => {
  const d = (s ?? '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('91')) return d.slice(-10);
  return d;
};

export const customerKey = (name: string, phone?: string): string =>
  `${normalizePhone(phone)}|${normalizeName(name)}`;

const editDistance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
};

const tokenTol = (t: string) => (t.length <= 3 ? 0 : t.length === 4 ? 1 : 2);

/** Rough Indic phonetic fold for name matching: Laxman ≈ Lakshman, Suraj ≈ Surajh. */
const phonetic = (s: string): string =>
  s.toLowerCase()
    .replace(/sh/g, 's').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/ch/g, 'c').replace(/bh/g, 'b').replace(/dh/g, 'd').replace(/th/g, 't').replace(/ph/g, 'f')
    .replace(/x/g, 'ks').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k')
    .replace(/h(?=[^aeiou])/, '')

/** 0 = no match, higher = stronger. ASR-spelling tolerant token match. */
export function nameMatchScore(query: string, candidate: string): number {
  const q = normalizeName(query);
  const c = normalizeName(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  const qT = q.split(' ');
  const cT = c.split(' ');
  if (c.includes(q) || q.includes(c)) return 80;
  const every = qT.every((t) => cT.some((ft) => ft.includes(t) || t.includes(ft) || phonetic(ft) === phonetic(t) || phonetic(ft).includes(phonetic(t)) || phonetic(t).includes(phonetic(ft)) || (tokenTol(t) > 0 && Math.abs(ft.length - t.length) <= tokenTol(t) && editDistance(t, ft) <= tokenTol(t))));
  if (every) return 60;
  // Partial overlap (surname only / first name only).
  const hits = qT.filter((t) => cT.some((ft) => ft === t || phonetic(ft) === phonetic(t) || (tokenTol(t) > 0 && editDistance(t, ft) <= tokenTol(t))));
  return hits.length ? Math.round((hits.length / Math.max(qT.length, cT.length)) * 40) : 0;
}

export function newCustomerId(now = new Date()): string {
  return `CUST-${now.toISOString().replace(/[^0-9A-Za-z]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
}

const stamp = () => new Date().toISOString();

/** Build a customer from a bill's free-text party fields. */
export function customerFromBill(b: Bill): Customer | null {
  const name = (b.customerName ?? '').trim();
  const phone = normalizePhone(b.customerPhone);
  if (!name && !phone) return null;
  const now = stamp();
  return { id: b.customerId ?? newCustomerId(), name: name || phone, phone, aliases: [], createdAt: now, updatedAt: now };
}

/** Derive a customer master from saved history (migration). Dedupes by phone, else normalized name. */
export function deriveCustomers(bills: Bill[]): Customer[] {
  const byKey = new Map<string, Customer>();
  // Keys whose master id already came from a bill: the FIRST bill-provided id
  // wins. Flipping to each later bill's id orphaned earlier bills (their
  // customerId no longer matched the master), hiding them from khata.
  const billIdKeys = new Set<string>();
  for (const b of bills) {
    const c = customerFromBill(b);
    if (!c) continue;
    const key = c.phone ? `p:${c.phone}` : `n:${normalizeName(c.name)}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, c);
      if (b.customerId) billIdKeys.add(key);
      continue;
    }
    if (c.name && normalizeName(c.name) !== normalizeName(existing.name) && !existing.aliases.some((a) => normalizeName(a) === normalizeName(c.name))) {
      existing.aliases = [...existing.aliases, c.name];
    }
    if (!existing.phone && c.phone) existing.phone = c.phone;
    // Adopt a bill-provided id only until one is adopted — then it stays stable.
    if (b.customerId && !billIdKeys.has(key)) {
      existing.id = b.customerId;
      billIdKeys.add(key);
    }
  }
  return [...byKey.values()];
}

/** Exact (phone or customerId) then fuzzy suggestions for a typed/spoken name. Never auto-merges. */
export function suggestCustomers(customers: Customer[], name: string, phone?: string): Customer[] {
  const ph = normalizePhone(phone);
  if (ph) {
    const byPhone = customers.filter((c) => c.phone && normalizePhone(c.phone) === ph);
    if (byPhone.length) return byPhone;
  }
  return customers
    .map((c) => ({ c, s: Math.max(nameMatchScore(name, c.name), ...c.aliases.map((a) => nameMatchScore(name, a))) }))
    .filter((r) => r.s >= 40)
    .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name))
    .map((r) => r.c);
}

/** Find by id, else by exact phone, else create. Returns the (possibly new) customer and updated list. */
export function findOrCreateCustomer(customers: Customer[], name: string, phone?: string): { customer: Customer | null; customers: Customer[] } {
  const cleanName = name.trim().replace(/\s+/g, ' ');
  const ph = normalizePhone(phone);
  if (!cleanName && !ph) return { customer: null, customers };
  const exact = customers.find((c) => (ph && c.phone && normalizePhone(c.phone) === ph) || normalizeName(c.name) === normalizeName(cleanName));
  if (exact) {
    if (ph && !exact.phone) {
      const updated = { ...exact, phone: ph, updatedAt: stamp() };
      return { customer: updated, customers: customers.map((c) => (c.id === exact.id ? updated : c)) };
    }
    return { customer: exact, customers };
  }
  const created: Customer = { id: newCustomerId(), name: cleanName || ph, phone: ph, aliases: [], createdAt: stamp(), updatedAt: stamp() };
  return { customer: created, customers: [...customers, created] };
}

/** Merge `duplicateId` into `primaryId`: keeps primary identity, folds name/phone/aliases, re-links bills+payments ids. */
export function mergeCustomers(customers: Customer[], primaryId: string, duplicateId: string): Customer[] {
  const primary = customers.find((c) => c.id === primaryId);
  const dup = customers.find((c) => c.id === duplicateId);
  if (!primary || !dup || primaryId === duplicateId) return customers;
  const aliases = Array.from(new Set([...primary.aliases, dup.name, ...dup.aliases].filter((a) => normalizeName(a) !== normalizeName(primary.name))));
  const merged: Customer = { ...primary, phone: primary.phone || dup.phone, aliases, updatedAt: stamp() };
  return customers.filter((c) => c.id !== duplicateId).map((c) => (c.id === primaryId ? merged : c));
}

/** Snapshot total when present, else line value net of discount (pre-tax fallback is fine for a zero check). */
const billFaceValuePaise = (b: Bill): number =>
  typeof b.totalPaise === 'number' && Number.isFinite(b.totalPaise)
    ? Math.max(0, Math.round(b.totalPaise))
    : Math.max(0, b.lines.reduce((s, l) => s + l.ratePaise * l.qty, 0) - (b.discountPaise || 0));

/**
 * A customer whose ledger is all-zero: no opening balance, no पक्का bill of
 * any value, no payment, no वापसी. Amount-based, not entry-count-based — a
 * ₹0 bill/payment/return still creates a ledger entry, but the hisab is just
 * as empty. This is the ₹0/₹0 ghost left behind when its real bill was
 * deleted (or a bill save failed after the master was created). A कच्चा-only
 * customer also lands here — कच्चा is a picking slip, not a sale.
 */
export function isEmptyCustomer(c: Customer, bills: Bill[], payments: Payment[], returns: SalesReturn[]): boolean {
  if (Math.round(c.openingPaise ?? 0) !== 0) return false;
  if (payments.some((p) => p.customerId === c.id && p.amountPaise > 0)) return false;
  if (returns.some((r) => r.customerId === c.id && r.amountPaise > 0)) return false;
  return !bills.some((b) => isPakka(b) && billBelongsToCustomer(b, c) && billFaceValuePaise(b) > 0);
}

/** Ids of empty (ghost) customers — the ids the Khata "delete empty customers" action targets. */
export function emptyCustomerIds(customers: Customer[], bills: Bill[], payments: Payment[], returns: SalesReturn[]): string[] {
  return customers.filter((c) => isEmptyCustomer(c, bills, payments, returns)).map((c) => c.id);
}

/**
 * Load-time cleanup of the automatically-safe kind only: drop empty customers
 * that NO bill references at all (not even a कच्चा). Customers referenced by a
 * कच्चा bill are kept — removing them is available as an explicit user action
 * in Khata, which also clears the bill's customer link.
 */
export function pruneEmptyCustomers(customers: Customer[], bills: Bill[], payments: Payment[], returns: SalesReturn[]): Customer[] {
  return customers.filter((c) =>
    !isEmptyCustomer(c, bills, payments, returns) || bills.some((b) => billBelongsToCustomer(b, c)));
}

/** Supplier twin of `isEmptyCustomer`: no opening, no purchase value, no payment value. */
export function isEmptySupplier(s: Supplier, purchases: Purchase[], payments: SupplierPayment[]): boolean {
  if (Math.round(s.openingPaise ?? 0) !== 0) return false;
  return !purchases.some((p) => p.supplierId === s.id && p.totalPaise > 0)
    && !payments.some((p) => p.supplierId === s.id && p.amountPaise > 0);
}

export function emptySupplierIds(suppliers: Supplier[], purchases: Purchase[], payments: SupplierPayment[]): string[] {
  return suppliers.filter((s) => isEmptySupplier(s, purchases, payments)).map((s) => s.id);
}

export function pruneEmptySuppliers(suppliers: Supplier[], purchases: Purchase[], payments: SupplierPayment[]): Supplier[] {
  return suppliers.filter((s) => !isEmptySupplier(s, purchases, payments));
}

/**
 * Does this bill belong to this customer? Any strong signal counts: id link,
 * matching phone, or matching name/alias. A stale/duplicate `customerId` on
 * the bill (e.g. from before a master merge/dedupe) must NOT hide the bill
 * from the real customer when phone or name still match — that made saved
 * पक्का bills invisible in khata. The one guard: a name match never merges
 * when both phones are present and DIFFERENT (same name, other person).
 */
export function billBelongsToCustomer(b: Bill, customer: Customer): boolean {
  if (b.customerId && b.customerId === customer.id) return true;
  const bp = normalizePhone(b.customerPhone);
  const cp = normalizePhone(customer.phone);
  const bn = normalizeName(b.customerName ?? '');
  const nameAgrees = !bn
    || bn === normalizeName(customer.name)
    || customer.aliases.some((a) => normalizeName(a) === bn)
    || nameMatchScore(b.customerName ?? '', customer.name) >= 60
    || customer.aliases.some((a) => nameMatchScore(b.customerName ?? '', a) >= 60);
  // Phone match counts only when the name does not contradict it — a bill
  // carrying another customer's id AND name must not double-count here just
  // because a phone field was copied from a previous bill.
  if (bp && cp && bp === cp && nameAgrees) return true;
  if (!bn) return false;
  if (bp && cp && bp !== cp) return false; // phones conflict — name match alone is not enough
  return bn === normalizeName(customer.name) || customer.aliases.some((a) => normalizeName(a) === bn);
}
