import type { Bill, BillLine, Customer, Expense, Item, Payment, Purchase, SalesReturn, Settings, StockAdjustment, Supplier, SupplierPayment } from '../core/types';
import { DEFAULT_SELLER_NAME, defaultSettings, emptyBill } from '../core/types';
import { deleteBillCascade, newBillId, pruneOrphanedBillLinks, sortBills, upsertBillInto, type BillCascadeResult, type BillStoreData } from '../core/bills';

const K = {
  inventory: 'eb_inventory_v1',
  settings: 'eb_settings_v1',
  draft: 'eb_draft_v1',
  history: 'eb_history_v1',
  nextBill: 'eb_next_bill_v1',
  customers: 'eb_customers_v1',
  payments: 'eb_payments_v1',
  suppliers: 'eb_suppliers_v1',
  purchases: 'eb_purchases_v1',
  supplierPayments: 'eb_supplier_payments_v1',
  returns: 'eb_returns_v1',
  stockAdj: 'eb_stock_adj_v1',
  expenses: 'eb_expenses_v1',
} as const;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}
/** Returns false when storage is full/unavailable — callers must surface this, never silently drop a bill. */
function write(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function isValidItem(v: unknown): v is Item {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  // Price is optional now (spoken at billing time); when present it must be a sane number.
  return typeof o.id === 'string' && typeof o.name === 'string' && typeof o.brand === 'string'
    && typeof o.category === 'string'
    && (o.pricePaise === undefined || (typeof o.pricePaise === 'number' && Number.isFinite(o.pricePaise) && o.pricePaise >= 0));
}

const numOrUndef = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined;

export function validateInventory(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isValidItem).map(({ pricePaise: _legacyPrice, ...i }) => ({
    ...i, model: typeof i.model === 'string' ? i.model : '', aliases: Array.isArray(i.aliases) ? i.aliases.filter((a) => typeof a === 'string') : [],
    unit: typeof i.unit === 'string' ? i.unit : 'pc', active: i.active !== false,
    ...(numOrUndef((i as unknown as Record<string, unknown>).openingStockQty) !== undefined ? { openingStockQty: numOrUndef((i as unknown as Record<string, unknown>).openingStockQty) } : {}),
    ...(numOrUndef((i as unknown as Record<string, unknown>).lowStockQty) !== undefined ? { lowStockQty: numOrUndef((i as unknown as Record<string, unknown>).lowStockQty) } : {}),
  }));
}

export async function loadInventory(): Promise<Item[]> {
  const cached = read<unknown>(K.inventory);
  if (cached) { const v = validateInventory(cached); if (v.length) return v; }
  try {
    const res = await fetch('/inventory.json');
    if (res.ok) {
      const v = validateInventory(await res.json());
      if (v.length) { write(K.inventory, v); return v; }
    }
  } catch { /* offline first run: fall through to empty */ }
  return [];
}

export const saveInventory = (items: Item[]) => write(K.inventory, items);
export const loadSettings = (): Settings => {
  const s = { ...defaultSettings, ...(read<Partial<Settings>>(K.settings) ?? {}) };
  // Hindi UI migration: shops still on the old English defaults get the Hindi names.
  if (!s.sellerName?.trim() || s.sellerName === 'Rajasthan Electricals') s.sellerName = DEFAULT_SELLER_NAME;
  if (s.shopName === 'Rajasthan Electricals' || s.shopName === 'My Electrical Shop') s.shopName = DEFAULT_SELLER_NAME;
  if (s.footerNote === 'Thank you! Visit again') s.footerNote = defaultSettings.footerNote;
  return s;
};
export const saveSettings = (s: Settings) => write(K.settings, s);

const isValidBillLine = (v: unknown): v is BillLine => {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.itemId === 'string' && typeof o.qty === 'number' && Number.isFinite(o.qty) && o.qty > 0
    && typeof o.ratePaise === 'number' && Number.isFinite(o.ratePaise) && o.ratePaise >= 0;
};

/**
 * Normalize one stored bill (v1 bills lack id/party fields): fills seller
 * (राजस्थान इलेक्ट्रिकल्स), blank customer, savedAt from createdAt, and a
 * synthesized id. Returns null for rows that cannot be a bill.
 */
export function normalizeBill(raw: unknown): Bill | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.number !== 'number' || !Number.isFinite(o.number) || !Array.isArray(o.lines)) return null;
  const createdAt = typeof o.createdAt === 'string' && o.createdAt ? o.createdAt : new Date().toISOString();
  const bill: Bill = {
    number: o.number,
    createdAt,
    sellerName: typeof o.sellerName === 'string' && o.sellerName.trim() ? o.sellerName.trim() : DEFAULT_SELLER_NAME,
    customerName: typeof o.customerName === 'string' ? o.customerName : '',
    customerPhone: typeof o.customerPhone === 'string' ? o.customerPhone : '',
    customerId: typeof o.customerId === 'string' && o.customerId.trim() ? o.customerId : undefined,
    totalPaise: typeof o.totalPaise === 'number' && Number.isFinite(o.totalPaise) && o.totalPaise >= 0 ? Math.round(o.totalPaise) : undefined,
    taxablePaise: numOrUndef(o.taxablePaise),
    taxPaise: numOrUndef(o.taxPaise),
    dueDateISO: typeof o.dueDateISO === 'string' && !Number.isNaN(Date.parse(o.dueDateISO)) ? o.dueDateISO : undefined,
    savedAt: typeof o.savedAt === 'string' && o.savedAt ? o.savedAt : createdAt,
    status: o.status === 'printed' ? 'printed' : 'saved',
    // Legacy bills (no kind) were final customer bills → 'pakka', so they never enter the warehouse queue.
    kind: o.kind === 'kaccha' ? 'kaccha' : 'pakka',
    warehouseState: (['saved', 'sent', 'returned', 'completed'] as const).find((s) => s === o.warehouseState),
    sentAt: typeof o.sentAt === 'string' && o.sentAt ? o.sentAt : undefined,
    servantReturnedAt: typeof o.servantReturnedAt === 'string' && o.servantReturnedAt ? o.servantReturnedAt : undefined,
    sourceBillId: typeof o.sourceBillId === 'string' && o.sourceBillId ? o.sourceBillId : undefined,
    sourceBillNumber: typeof o.sourceBillNumber === 'number' && Number.isFinite(o.sourceBillNumber) ? Math.floor(o.sourceBillNumber) : undefined,
    pakkaBillId: typeof o.pakkaBillId === 'string' && o.pakkaBillId ? o.pakkaBillId : undefined,
    referenceBillNumber: typeof o.referenceBillNumber === 'string' && o.referenceBillNumber ? o.referenceBillNumber.slice(0, 20) : undefined,
    lines: o.lines.filter(isValidBillLine).map((l) => ({
      itemId: l.itemId,
      name: typeof l.name === 'string' ? l.name : l.itemId,
      brand: typeof l.brand === 'string' ? l.brand : '',
      model: typeof l.model === 'string' ? l.model : '',
      category: typeof l.category === 'string' && l.category ? l.category : undefined,
      unit: typeof l.unit === 'string' ? l.unit : 'pc',
      ratePaise: Math.round(l.ratePaise),
      qty: Math.floor(l.qty),
    })),
    discountPaise: typeof o.discountPaise === 'number' && Number.isFinite(o.discountPaise) ? Math.max(0, Math.round(o.discountPaise)) : 0,
  };
  bill.id = typeof o.id === 'string' && o.id.trim() ? o.id : newBillId(bill);
  return bill;
}

/** Validate an untrusted bills payload (import/export file or legacy history): normalized, deduped by id, newest first. */
export function validateBills(raw: unknown): Bill[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Bill>();
  for (const entry of raw) {
    const b = normalizeBill(entry);
    if (b?.id) byId.set(b.id, b);
  }
  return sortBills([...byId.values()]);
}

export const loadHistory = (): Bill[] => validateBills(read<unknown>(K.history));
export const saveHistory = (h: Bill[]): boolean => write(K.history, h);

/** Upsert one saved bill into the common store. Returns false on quota failure (history in memory keeps the bill). */
export function upsertBill(history: Bill[], bill: Bill): { ok: boolean; history: Bill[] } {
  const next = upsertBillInto(history, bill);
  return { ok: write(K.history, next), history: next };
}

/** Plain single-bill removal WITHOUT cascade cleanup. Prefer `deleteBillWithCascade`. */
export const deleteBill = (history: Bill[], id: string): { ok: boolean; history: Bill[] } => {
  const next = history.filter((b) => b.id !== id);
  return { ok: write(K.history, next), history: next };
};

/**
 * Delete a bill and persist its whole cascade (linked पक्का/वापसी removed,
 * payment links cleared, कच्चा↔पक्का links healed). `ok` is false when any
 * of the three stores could not be written — callers must not apply state.
 */
export const deleteBillWithCascade = (data: BillStoreData, id: string): { ok: boolean; result: BillCascadeResult } => {
  const result = deleteBillCascade(data, id);
  const ok = write(K.history, result.bills) && write(K.payments, result.payments) && write(K.returns, result.returns);
  return { ok, result };
};

/** Load-time healing for deletions made before cascade cleanup existed (see `pruneOrphanedBillLinks`). */
export const pruneLoadedBillLinks = (data: BillStoreData): BillCascadeResult => pruneOrphanedBillLinks(data);
export const loadNextBillNumber = (): number => read<number>(K.nextBill) ?? 1042;
export const saveNextBillNumber = (n: number) => write(K.nextBill, n);

export function loadDraft(settings?: Settings): Bill {
  const raw = read<Record<string, unknown>>(K.draft);
  const d = normalizeBill(raw);
  // A draft is never a saved bill: strip identity so saving it creates a fresh record.
  // A pre-feature draft has no kind recorded — it was a bill being started, so it resumes as कच्चा.
  // An in-progress पक्का draft keeps its kind + source link (only its own saved-identity is stripped).
  if (d) return {
    ...d,
    id: undefined, savedAt: undefined, status: undefined,
    kind: raw && typeof raw === 'object' && 'kind' in raw ? d.kind : 'kaccha',
    warehouseState: d.kind === 'kaccha' ? undefined : d.warehouseState,
    pakkaBillId: undefined,
    sellerName: d.sellerName || settings?.sellerName,
  };
  return emptyBill(loadNextBillNumber(), undefined, { sellerName: settings?.sellerName });
}
export const saveDraft = (b: Bill) => write(K.draft, b);

/** Full backup bundle (bills + customers + payments). Old bills-only array exports still import. */
export interface LedgerBackup {
  version: 1; bills: Bill[]; customers: Customer[]; payments: Payment[];
  suppliers?: Supplier[]; purchases?: Purchase[]; supplierPayments?: SupplierPayment[];
  returns?: SalesReturn[]; stockAdjustments?: StockAdjustment[]; expenses?: Expense[];
}

export function isValidCustomer(v: unknown): v is Customer {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && o.id.trim() !== '' && typeof o.name === 'string' && o.name.trim() !== '';
}

export function validateCustomers(raw: unknown): Customer[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Customer>();
  for (const entry of raw) {
    if (!isValidCustomer(entry)) continue;
    const o = entry as unknown as Record<string, unknown>;
    const now = new Date().toISOString();
    byId.set(entry.id, {
      id: entry.id,
      name: entry.name.trim(),
      phone: typeof o.phone === 'string' ? o.phone : '',
      aliases: Array.isArray(o.aliases) ? o.aliases.filter((a): a is string => typeof a === 'string') : [],
      gstin: typeof o.gstin === 'string' && o.gstin.trim() ? o.gstin.trim() : undefined,
      state: typeof o.state === 'string' && o.state.trim() ? o.state.trim() : undefined,
      creditDays: numOrUndef(o.creditDays),
      openingPaise: numOrUndef(o.openingPaise),
      openingDate: typeof o.openingDate === 'string' && !Number.isNaN(Date.parse(o.openingDate)) ? o.openingDate : undefined,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const PAYMENT_METHODS = ['cash', 'upi', 'bank', 'cheque'] as const;

export function isValidPayment(v: unknown): v is Payment {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && o.id.trim() !== ''
    && typeof o.customerId === 'string' && o.customerId.trim() !== ''
    && typeof o.amountPaise === 'number' && Number.isFinite(o.amountPaise) && o.amountPaise > 0
    && typeof o.date === 'string' && !Number.isNaN(Date.parse(o.date));
}

export function validatePayments(raw: unknown, customerIds?: Set<string>): Payment[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Payment>();
  for (const entry of raw) {
    if (!isValidPayment(entry)) continue;
    if (customerIds && !customerIds.has(entry.customerId)) continue;
    const o = entry as unknown as Record<string, unknown>;
    const now = new Date().toISOString();
    byId.set(entry.id, {
      id: entry.id,
      customerId: entry.customerId,
      amountPaise: Math.round(entry.amountPaise),
      date: entry.date,
      method: (PAYMENT_METHODS as readonly string[]).includes(String(o.method)) ? (o.method as Payment['method']) : 'cash',
      note: typeof o.note === 'string' && o.note.trim() ? o.note.slice(0, 120) : undefined,
      billId: typeof o.billId === 'string' && o.billId.trim() ? o.billId : undefined,
      source: o.source === 'voice' ? 'voice' : 'manual',
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export const loadCustomers = (): Customer[] => validateCustomers(read<unknown>(K.customers));
export const saveCustomers = (c: Customer[]): boolean => write(K.customers, c);
export const loadPayments = (): Payment[] => validatePayments(read<unknown>(K.payments));
export const savePayments = (p: Payment[]): boolean => write(K.payments, p);

export function newPaymentId(now = new Date()): string {
  return `PAY-${now.toISOString().replace(/[^0-9A-Za-z]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
}
export const newId = (prefix: string, now = new Date()): string =>
  `${prefix}-${now.toISOString().replace(/[^0-9A-Za-z]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;

// --- Suppliers / purchases / supplier payments / returns / stock adj / expenses ---

export function validateSuppliers(raw: unknown): Supplier[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Supplier>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || typeof o.name !== 'string' || !o.name.trim()) continue;
    const now = new Date().toISOString();
    byId.set(o.id, {
      id: o.id, name: o.name.trim(), phone: typeof o.phone === 'string' ? o.phone : '',
      gstin: typeof o.gstin === 'string' && o.gstin.trim() ? o.gstin.trim() : undefined,
      state: typeof o.state === 'string' && o.state.trim() ? o.state.trim() : undefined,
      creditDays: numOrUndef(o.creditDays), openingPaise: numOrUndef(o.openingPaise),
      openingDate: typeof o.openingDate === 'string' && !Number.isNaN(Date.parse(o.openingDate)) ? o.openingDate : undefined,
      aliases: Array.isArray(o.aliases) ? o.aliases.filter((a): a is string => typeof a === 'string') : [],
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export const loadSuppliers = (): Supplier[] => validateSuppliers(read<unknown>(K.suppliers));
export const saveSuppliers = (s: Supplier[]): boolean => write(K.suppliers, s);

const isValidLine = (v: unknown): v is Purchase['lines'][number] => {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.itemId === 'string' && o.itemId !== '' && typeof o.qty === 'number' && Number.isFinite(o.qty) && o.qty > 0
    && typeof o.ratePaise === 'number' && Number.isFinite(o.ratePaise) && o.ratePaise >= 0;
};
const cleanLine = (l: Purchase['lines'][number]): Purchase['lines'][number] => ({
  itemId: l.itemId, name: typeof l.name === 'string' ? l.name : l.itemId,
  brand: typeof l.brand === 'string' ? l.brand : '', model: typeof l.model === 'string' ? l.model : '',
  category: typeof l.category === 'string' && l.category ? l.category : undefined,
  unit: typeof l.unit === 'string' ? l.unit : 'pc', ratePaise: Math.round(l.ratePaise), qty: Math.floor(l.qty),
});

export function validatePurchases(raw: unknown): Purchase[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Purchase>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || typeof o.supplierId !== 'string' || !o.supplierId.trim() || !Array.isArray(o.lines)) continue;
    const lines = (o.lines as unknown[]).filter(isValidLine).map(cleanLine);
    if (!lines.length) continue;
    const now = new Date().toISOString();
    const computed = lines.reduce((s, l) => s + l.ratePaise * l.qty, 0);
    byId.set(o.id, {
      id: o.id, supplierId: o.supplierId,
      supplierName: typeof o.supplierName === 'string' ? o.supplierName : undefined,
      date: typeof o.date === 'string' && !Number.isNaN(Date.parse(o.date)) ? o.date : now,
      billRef: typeof o.billRef === 'string' && o.billRef.trim() ? o.billRef.trim().slice(0, 40) : undefined,
      lines, totalPaise: numOrUndef(o.totalPaise) ?? computed,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
export const loadPurchases = (): Purchase[] => validatePurchases(read<unknown>(K.purchases));
export const savePurchases = (p: Purchase[]): boolean => write(K.purchases, p);

export function validateSupplierPayments(raw: unknown, supplierIds?: Set<string>): SupplierPayment[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SupplierPayment>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || typeof o.supplierId !== 'string' || !o.supplierId.trim()) continue;
    if (supplierIds && !supplierIds.has(o.supplierId)) continue;
    if (typeof o.amountPaise !== 'number' || !Number.isFinite(o.amountPaise) || o.amountPaise <= 0) continue;
    if (typeof o.date !== 'string' || Number.isNaN(Date.parse(o.date))) continue;
    const now = new Date().toISOString();
    byId.set(o.id, {
      id: o.id, supplierId: o.supplierId, amountPaise: Math.round(o.amountPaise), date: o.date,
      method: (PAYMENT_METHODS as readonly string[]).includes(String(o.method)) ? (o.method as Payment['method']) : 'cash',
      note: typeof o.note === 'string' && o.note.trim() ? o.note.slice(0, 120) : undefined,
      purchaseId: typeof o.purchaseId === 'string' && o.purchaseId.trim() ? o.purchaseId : undefined,
      source: o.source === 'voice' ? 'voice' : 'manual',
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
export const loadSupplierPayments = (): SupplierPayment[] => validateSupplierPayments(read<unknown>(K.supplierPayments));
export const saveSupplierPayments = (p: SupplierPayment[]): boolean => write(K.supplierPayments, p);

export function validateReturns(raw: unknown): SalesReturn[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SalesReturn>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || typeof o.customerId !== 'string' || !o.customerId.trim() || !Array.isArray(o.lines)) continue;
    const lines = (o.lines as unknown[]).filter(isValidLine).map(cleanLine);
    if (!lines.length) continue;
    const now = new Date().toISOString();
    byId.set(o.id, {
      id: o.id, customerId: o.customerId,
      billId: typeof o.billId === 'string' && o.billId.trim() ? o.billId : undefined,
      billNumber: numOrUndef(o.billNumber),
      date: typeof o.date === 'string' && !Number.isNaN(Date.parse(o.date)) ? o.date : now,
      lines, amountPaise: numOrUndef(o.amountPaise) ?? lines.reduce((s, l) => s + l.ratePaise * l.qty, 0),
      note: typeof o.note === 'string' && o.note.trim() ? o.note.slice(0, 120) : undefined,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
    });
  }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
export const loadReturns = (): SalesReturn[] => validateReturns(read<unknown>(K.returns));
export const saveReturns = (r: SalesReturn[]): boolean => write(K.returns, r);

export function validateStockAdjustments(raw: unknown): StockAdjustment[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is StockAdjustment => {
    if (!e || typeof e !== 'object') return false;
    const o = e as Record<string, unknown>;
    return typeof o.id === 'string' && o.id !== '' && typeof o.itemId === 'string' && o.itemId !== ''
      && typeof o.qtyDelta === 'number' && Number.isFinite(o.qtyDelta) && o.qtyDelta !== 0
      && typeof o.date === 'string' && !Number.isNaN(Date.parse(o.date));
  }).map((a) => ({ ...a, qtyDelta: Math.floor(a.qtyDelta), createdAt: typeof a.createdAt === 'string' ? a.createdAt : a.date }));
}
export const loadStockAdjustments = (): StockAdjustment[] => validateStockAdjustments(read<unknown>(K.stockAdj));
export const saveStockAdjustments = (a: StockAdjustment[]): boolean => write(K.stockAdj, a);

export function validateExpenses(raw: unknown): Expense[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is Expense => {
    if (!e || typeof e !== 'object') return false;
    const o = e as Record<string, unknown>;
    return typeof o.id === 'string' && o.id !== '' && typeof o.amountPaise === 'number' && Number.isFinite(o.amountPaise) && o.amountPaise > 0
      && typeof o.date === 'string' && !Number.isNaN(Date.parse(o.date));
  }).map((e) => ({ id: e.id, date: e.date, amountPaise: Math.round(e.amountPaise), note: typeof e.note === 'string' ? e.note.slice(0, 120) : '', createdAt: typeof e.createdAt === 'string' ? e.createdAt : e.date }));
}
export const loadExpenses = (): Expense[] => validateExpenses(read<unknown>(K.expenses));
export const saveExpenses = (e: Expense[]): boolean => write(K.expenses, e);

export { K as storageKeys };
