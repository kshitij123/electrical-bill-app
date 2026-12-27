import { billTotals } from './bill';
import { billBelongsToCustomer, normalizePhone } from './customers';
import { billKindOf, isPakka } from './types';
import { tr, type Lang } from '../lang';
import type { Bill, Customer, Payment, Purchase, SalesReturn, Settings, Supplier, SupplierPayment } from './types';

export const billDateISO = (b: Bill): string => b.savedAt || b.createdAt;

/** Payable amount of a saved bill: snapshot totalPaise when present, else recompute with settings. */
export function billAmountPaise(b: Bill, settings: Settings): number {
  if (typeof b.totalPaise === 'number' && Number.isFinite(b.totalPaise)) return Math.max(0, Math.round(b.totalPaise));
  return billTotals(b, settings).totalPaise;
}

export function paymentBelongsToCustomer(p: Payment, customer: Customer): boolean {
  return p.customerId === customer.id;
}

export interface BillAllocation { bill: Bill; amountPaise: number; paidPaise: number; remainingPaise: number; }

export interface LedgerEntry {
  kind: 'bill' | 'payment' | 'opening' | 'return' | 'purchase';
  dateISO: string;
  label: string;
  billNumber?: number;
  amountPaise: number; // + bill, - payment
  paymentMethod?: Payment['method'];
  paymentId?: string;
  balanceAfterPaise: number;
}

export interface CustomerLedger {
  customer: Customer;
  bills: Bill[]; // pakka only, chronological
  payments: Payment[]; // chronological
  totalBoughtPaise: number;
  totalPaidPaise: number;
  totalReturnedPaise: number;
  openingPaise: number;
  duePaise: number; // >0 owes shop
  advancePaise: number; // >0 shop owes customer
  allocations: BillAllocation[];
  entries: LedgerEntry[];
  lastActivityISO?: string;
}

/** Due date of a bill: snapshot, else bill date + customer/settings credit days. */
export function dueDateOfBill(b: Bill, customer: Customer | undefined, settings: Settings): string {
  if (b.dueDateISO) return b.dueDateISO;
  const days = customer?.creditDays ?? settings.defaultCreditDays ?? 30;
  const t = Date.parse(billDateISO(b));
  return new Date((Number.isNaN(t) ? Date.now() : t) + Math.max(0, days) * 86400000).toISOString();
}

const byDateAsc = <T,>(get: (t: T) => string) => (a: T, b: T) => (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0);

/** Sales bills for a customer: पक्का only (कच्चा is a picking slip, not a sale). */
export function salesBillsOfCustomer(bills: Bill[], customer: Customer): Bill[] {
  return bills.filter((b) => isPakka(b) && billBelongsToCustomer(b, customer)).sort(byDateAsc(billDateISO));
}

export function computeLedger(customer: Customer, bills: Bill[], payments: Payment[], settings: Settings, returns: SalesReturn[] = [], lang: Lang = 'hi'): CustomerLedger {
  const cb = salesBillsOfCustomer(bills, customer);
  const cp = payments.filter((p) => paymentBelongsToCustomer(p, customer)).sort(byDateAsc((p) => p.date));
  const cr = returns.filter((r) => r.customerId === customer.id).sort(byDateAsc((r) => r.date));
  const openingPaise = Math.round(customer.openingPaise ?? 0);
  const billsTotal = cb.reduce((s, b) => s + billAmountPaise(b, settings), 0);
  const totalBoughtPaise = billsTotal + Math.max(0, openingPaise);
  const totalReturnedPaise = cr.reduce((s, r) => s + r.amountPaise, 0);
  const totalPaidPaise = cp.reduce((s, p) => s + p.amountPaise, 0) + totalReturnedPaise + Math.max(0, -openingPaise);

  // Allocation: bill-linked payments settle that bill first; the rest (payments + return credits) settle oldest bills first (FIFO). This is also how a stored advance auto-adjusts the next bill.
  const paidByBill = new Map<string, number>();
  const unlinked: Payment[] = [];
  for (const p of cp) {
    if (p.billId && cb.some((b) => b.id === p.billId)) paidByBill.set(p.billId, (paidByBill.get(p.billId) ?? 0) + p.amountPaise);
    else unlinked.push(p);
  }
  let pool = unlinked.reduce((s, p) => s + p.amountPaise, 0) + totalReturnedPaise;
  const allocations: BillAllocation[] = cb.map((b) => {
    const amountPaise = billAmountPaise(b, settings);
    let paidPaise = paidByBill.get(b.id ?? '') ?? 0;
    const fromPool = Math.min(pool, Math.max(0, amountPaise - paidPaise));
    paidPaise += fromPool;
    pool -= fromPool;
    return { bill: b, amountPaise, paidPaise, remainingPaise: Math.max(0, amountPaise - paidPaise) };
  });

  const entries: LedgerEntry[] = [];
  const raw: Array<Omit<LedgerEntry, 'balanceAfterPaise'>> = [
    ...(openingPaise !== 0 ? [{
      kind: 'opening' as const, dateISO: customer.openingDate || customer.createdAt,
      label: tr(lang, "पुराना बाकी (Bizi/opening)"),
      amountPaise: openingPaise,
    }] : []),
    ...cb.map((b): Omit<LedgerEntry, 'balanceAfterPaise'> => ({
      kind: 'bill', dateISO: billDateISO(b),
      label: tr(lang, `बिल #${b.number}`),
      billNumber: b.number,
      amountPaise: billAmountPaise(b, settings),
    })),
    ...cp.map((p): Omit<LedgerEntry, 'balanceAfterPaise'> => ({
      kind: 'payment', dateISO: p.date,
      label: p.note?.trim() || tr(lang, `पेमेंट (${p.method})`),
      amountPaise: -p.amountPaise,
      paymentMethod: p.method,
      paymentId: p.id,
    })),
    ...cr.map((r): Omit<LedgerEntry, 'balanceAfterPaise'> => ({
      kind: 'return', dateISO: r.date,
      label: r.note?.trim() || tr(lang, `वापसी${r.billNumber ? ` (बिल #${r.billNumber})` : ''}`),
      amountPaise: -r.amountPaise,
    })),
  ].sort((a, b) => (a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : a.kind === b.kind ? 0 : a.kind === 'payment' || a.kind === 'return' ? 1 : -1));
  let balance = 0;
  for (const e of raw) { balance += e.amountPaise; entries.push({ ...e, balanceAfterPaise: balance }); }

  return {
    customer, bills: cb, payments: cp,
    totalBoughtPaise, totalPaidPaise, totalReturnedPaise, openingPaise,
    duePaise: Math.max(0, totalBoughtPaise - totalPaidPaise),
    advancePaise: Math.max(0, totalPaidPaise - totalBoughtPaise),
    allocations, entries,
    lastActivityISO: raw.length ? raw[raw.length - 1].dateISO : undefined,
  };
}

export interface ShopTotals {
  totalOutstandingPaise: number;
  totalAdvancePaise: number;
  salesTodayPaise: number;
  salesThisMonthPaise: number;
  collectionsTodayPaise: number;
  collectionsThisMonthPaise: number;
  customersWithDue: number;
}

const sameDay = (iso: string, ref: Date) => {
  const d = new Date(iso);
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth() && d.getDate() === ref.getDate();
};
const sameMonth = (iso: string, ref: Date) => {
  const d = new Date(iso);
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
};

export function shopTotals(bills: Bill[], payments: Payment[], customers: Customer[], settings: Settings, now = new Date()): ShopTotals {
  const pakka = bills.filter(isPakka);
  let outstanding = 0; let advance = 0; let withDue = 0;
  for (const c of customers) {
    const l = computeLedger(c, bills, payments, settings);
    outstanding += l.duePaise; advance += l.advancePaise;
    if (l.duePaise > 0) withDue++;
  }
  return {
    totalOutstandingPaise: outstanding,
    totalAdvancePaise: advance,
    customersWithDue: withDue,
    salesTodayPaise: pakka.filter((b) => sameDay(billDateISO(b), now)).reduce((s, b) => s + billAmountPaise(b, settings), 0),
    salesThisMonthPaise: pakka.filter((b) => sameMonth(billDateISO(b), now)).reduce((s, b) => s + billAmountPaise(b, settings), 0),
    collectionsTodayPaise: payments.filter((p) => sameDay(p.date, now)).reduce((s, p) => s + p.amountPaise, 0),
    collectionsThisMonthPaise: payments.filter((p) => sameMonth(p.date, now)).reduce((s, p) => s + p.amountPaise, 0),
  };
}

/** Oldest unpaid due date for a customer ledger (snapshot dueDate, else bill date + credit days); undefined when settled. */
export function oldestDueISO(l: CustomerLedger, settings?: Settings): string | undefined {
  const due = l.allocations.filter((a) => a.remainingPaise > 0);
  if (!due.length) {
    // Opening due with no bill allocation still ages from its opening date.
    return l.openingPaise > 0 && l.duePaise > 0 ? (l.customer.openingDate || l.customer.createdAt) : undefined;
  }
  const settingsish = settings ?? ({ defaultCreditDays: 30 } as Settings);
  return dueDateOfBill(due[0].bill, l.customer, settingsish);
}

export interface AgeingBuckets { notDuePaise: number; d0_30Paise: number; d31_60Paise: number; d61_90Paise: number; d90plusPaise: number; totalPaise: number; }

/** Age remaining dues by days past due date. Opening due (no bill) ages from opening date. */
export function ageingForLedger(l: CustomerLedger, settings: Settings, now = new Date()): AgeingBuckets {
  const out: AgeingBuckets = { notDuePaise: 0, d0_30Paise: 0, d31_60Paise: 0, d61_90Paise: 0, d90plusPaise: 0, totalPaise: 0 };
  const add = (dueISO: string, amount: number) => {
    if (amount <= 0) return;
    const days = Math.floor((now.getTime() - Date.parse(dueISO)) / 86400000);
    out.totalPaise += amount;
    if (Number.isNaN(days) || days < 0) out.notDuePaise += amount;
    else if (days <= 30) out.d0_30Paise += amount;
    else if (days <= 60) out.d31_60Paise += amount;
    else if (days <= 90) out.d61_90Paise += amount;
    else out.d90plusPaise += amount;
  };
  // Opening due is settled first by any credits in allocation terms: approximate by reducing opening remaining by advance-side pool leftovers.
  const openingRemaining = Math.max(0, Math.min(Math.max(0, l.openingPaise), l.duePaise) - l.allocations.reduce((s, a) => s + a.remainingPaise, 0) + Math.max(0, l.openingPaise));
  const openingDueRemain = Math.max(0, Math.max(0, l.openingPaise) - Math.max(0, l.totalPaidPaise - l.allocations.reduce((s, a) => s + a.paidPaise, 0)));
  void openingRemaining;
  if (openingDueRemain > 0) add(l.customer.openingDate || l.customer.createdAt, openingDueRemain);
  for (const a of l.allocations) {
    if (a.remainingPaise > 0) add(dueDateOfBill(a.bill, l.customer, settings), a.remainingPaise);
  }
  return out;
}

// --- Supplier (dena) ledger: same rules, mirrored --------------------------------

export interface SupplierLedger {
  supplier: Supplier;
  purchases: Purchase[];
  payments: SupplierPayment[];
  totalBoughtPaise: number;
  totalPaidPaise: number;
  openingPaise: number;
  duePaise: number; // >0 we owe supplier
  advancePaise: number; // >0 supplier owes us / advance paid
  allocations: Array<{ purchase: Purchase; amountPaise: number; paidPaise: number; remainingPaise: number }>;
  entries: LedgerEntry[];
}

export function computeSupplierLedger(supplier: Supplier, purchases: Purchase[], payments: SupplierPayment[], lang: Lang = 'hi'): SupplierLedger {
  const pur = purchases.filter((p) => p.supplierId === supplier.id).sort(byDateAsc((p) => p.date));
  const pay = payments.filter((p) => p.supplierId === supplier.id).sort(byDateAsc((p) => p.date));
  const openingPaise = Math.round(supplier.openingPaise ?? 0);
  const totalBoughtPaise = pur.reduce((s, p) => s + p.totalPaise, 0) + Math.max(0, openingPaise);
  const totalPaidPaise = pay.reduce((s, p) => s + p.amountPaise, 0) + Math.max(0, -openingPaise);
  const paidByPurchase = new Map<string, number>();
  const unlinked: SupplierPayment[] = [];
  for (const p of pay) {
    if (p.purchaseId && pur.some((x) => x.id === p.purchaseId)) paidByPurchase.set(p.purchaseId, (paidByPurchase.get(p.purchaseId) ?? 0) + p.amountPaise);
    else unlinked.push(p);
  }
  let pool = unlinked.reduce((s, p) => s + p.amountPaise, 0);
  const allocations = pur.map((purchase) => {
    let paidPaise = paidByPurchase.get(purchase.id) ?? 0;
    const fromPool = Math.min(pool, Math.max(0, purchase.totalPaise - paidPaise));
    paidPaise += fromPool; pool -= fromPool;
    return { purchase, amountPaise: purchase.totalPaise, paidPaise, remainingPaise: Math.max(0, purchase.totalPaise - paidPaise) };
  });
  const raw: Array<Omit<LedgerEntry, 'balanceAfterPaise'>> = [
    ...(openingPaise !== 0 ? [{ kind: 'opening' as const, dateISO: supplier.openingDate || supplier.createdAt, label: tr(lang, "पुराना बाकी (opening)"), amountPaise: openingPaise }] : []),
    ...pur.map((p): Omit<LedgerEntry, 'balanceAfterPaise'> => ({ kind: 'purchase', dateISO: p.date, label: tr(lang, `खरीद${p.billRef ? ` (${p.billRef})` : ''}`), amountPaise: p.totalPaise })),
    ...pay.map((p): Omit<LedgerEntry, 'balanceAfterPaise'> => ({ kind: 'payment', dateISO: p.date, label: p.note?.trim() || tr(lang, `पेमेंट (${p.method})`), amountPaise: -p.amountPaise, paymentMethod: p.method, paymentId: p.id })),
  ].sort((a, b) => (a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : 0));
  let balance = 0;
  const entries = raw.map((e) => { balance += e.amountPaise; return { ...e, balanceAfterPaise: balance }; });
  return {
    supplier, purchases: pur, payments: pay, totalBoughtPaise, totalPaidPaise, openingPaise,
    duePaise: Math.max(0, totalBoughtPaise - totalPaidPaise),
    advancePaise: Math.max(0, totalPaidPaise - totalBoughtPaise),
    allocations, entries,
  };
}

export { billKindOf, normalizePhone };
