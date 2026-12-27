export interface Item {
  id: string;
  name: string;
  brand: string;
  category: string;
  model: string;
  aliases: string[];
  /**
   * Legacy inventory price in paise — OPTIONAL. Inventory now stores names/details
   * only; the selling price is spoken by the shopkeeper at billing time and put on
   * the bill line. A leftover price from an older inventory is only a fallback default.
   */
  pricePaise?: number;
  unit: string;
  active: boolean;
  /** Opening/book stock when tracking is enabled (units). Absent = stock not tracked for this item. */
  openingStockQty?: number;
  /** Low-stock alert threshold (units). Default 5 when tracked. */
  lowStockQty?: number;
}

export interface BillLine {
  itemId: string;
  name: string;
  brand: string;
  model: string;
  /** Optional on legacy bills (backfilled from inventory); snapshotted for sales-by-category reporting. */
  category?: string;
  unit: string;
  ratePaise: number;
  qty: number;
}

/** Customer master record — the khata identity. Bill snapshots keep their own name/phone for printing. */
export interface Customer {
  id: string;
  name: string;
  phone: string;
  aliases: string[];
  gstin?: string;
  state?: string;
  /** Days allowed to pay (udhari muddat). 0/absent uses Settings.defaultCreditDays at bill save. */
  creditDays?: number;
  /** Signed opening balance migrated from Bizi/paper khata: >0 customer owed us, <0 advance with customer. Paise. */
  openingPaise?: number;
  openingDate?: string; // ISO
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

/** Supplier master record — the dena side of the khata (what we owe them). */
export interface Supplier {
  id: string;
  name: string;
  phone: string;
  gstin?: string;
  state?: string;
  creditDays?: number;
  openingPaise?: number; // >0 we owe supplier, <0 advance paid to supplier
  openingDate?: string;
  aliases: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseLine {
  itemId: string;
  name: string;
  brand: string;
  model: string;
  category?: string;
  unit: string;
  ratePaise: number;
  qty: number;
}

/** Stock purchase from a supplier (kharid). Adds stock; payable sits in supplier khata until paid. */
export interface Purchase {
  id: string;
  supplierId: string;
  supplierName?: string;
  date: string; // ISO
  billRef?: string;
  lines: PurchaseLine[];
  totalPaise: number;
  createdAt: string;
  updatedAt: string;
}

/** Payment made TO a supplier. Mirrors Payment for the customer side. */
export interface SupplierPayment {
  id: string;
  supplierId: string;
  amountPaise: number;
  date: string;
  method: PaymentMethod;
  note?: string;
  purchaseId?: string;
  source: 'manual' | 'voice';
  createdAt: string;
  updatedAt: string;
}

/** Manual stock correction (count/breakage). qtyDelta signed. */
export interface StockAdjustment {
  id: string;
  itemId: string;
  qtyDelta: number;
  date: string;
  note?: string;
  createdAt: string;
}

/** Cash withdrawal / shop expense — keeps derived day-book cash honest. */
export interface Expense {
  id: string;
  date: string;
  amountPaise: number;
  note: string;
  createdAt: string;
}

/** Sales return / credit note against a पक्का bill: khata credit + stock-in. */
export interface SalesReturn {
  id: string;
  customerId: string;
  billId?: string;
  billNumber?: number;
  date: string;
  lines: Array<Pick<PurchaseLine, 'itemId' | 'name' | 'brand' | 'model' | 'category' | 'unit' | 'ratePaise' | 'qty'>>;
  amountPaise: number;
  note?: string;
  createdAt: string;
}

export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'cheque';

/** One collection against udhari. Amounts are integer paise. `billId` links explicitly; otherwise settled FIFO. */
export interface Payment {
  id: string;
  customerId: string;
  amountPaise: number;
  date: string; // ISO date/datetime
  method: PaymentMethod;
  note?: string;
  billId?: string;
  source: 'manual' | 'voice';
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_SELLER_NAME = 'राजस्थान इलेक्ट्रिकल्स';

/** कच्चा = requested-quantity picking bill; पक्का = final actually-found bill (same number). */
export type BillKind = 'kaccha' | 'pakka';

export type WarehouseState = 'saved' | 'sent' | 'returned' | 'completed';

export interface Bill {
  /** Stable identity assigned at first save; absent on an unsaved draft. */
  id?: string;
  number: number;
  createdAt: string; // ISO
  /** Seller snapshot at save time — later Settings edits never rewrite saved bills. */
  sellerName?: string;
  /** Entered manually or from speech; ''/absent when not given. */
  customerName?: string;
  customerPhone?: string;
  /** Customer master id when resolved at save; absent on legacy/unlinked bills. */
  customerId?: string;
  /** Payable total snapshot (paise) at save time — reports must not recompute with later Settings. */
  totalPaise?: number;
  /** Taxable value + tax snapshots (paise) at save, for GST register without recomputation. */
  taxablePaise?: number;
  taxPaise?: number;
  /** Due date (ISO): bill date + customer credit days at save. Powers ageing/overdue. */
  dueDateISO?: string;
  /** ISO timestamp of first save; absent on an unsaved draft. */
  savedAt?: string;
  status?: 'saved' | 'printed';
  /** Document kind. Absent on legacy bills (migrated to 'pakka' by storage normalizeBill). */
  kind?: BillKind;
  /** कच्चा only: saved → picking slip sent → servant returned → pakka completed. */
  warehouseState?: WarehouseState;
  sentAt?: string;
  /** Servant-confirmation gate: set when the shopkeeper confirms the servant is back. */
  servantReturnedAt?: string;
  /** पक्का → its कच्चा bill id. */
  sourceBillId?: string;
  /** पक्का → कच्चा bill number (same number as the पक्का; kept explicit for display). */
  sourceBillNumber?: number;
  /** कच्चा → its पक्का bill id, set when the पक्का is first saved. */
  pakkaBillId?: string;
  /** कच्चा number stated by speech/typing before lookup resolves (draft/unlinked पक्का only). */
  referenceBillNumber?: string;
  lines: BillLine[];
  discountPaise: number;
}

export interface Settings {
  shopName: string;
  /** Seller printed on every bill; defaults to राजस्थान इलेक्ट्रिकल्स and is snapshotted per bill. */
  sellerName: string;
  address: string;
  phone: string;
  gstin: string;
  taxPercent: number;
  /** true: line prices already include tax (shown as breakup). false: tax added on top. */
  taxInclusive: boolean;
  billPrefix: string;
  footerNote: string;
  /** Voice billing (Sarvam via local proxy). Off hides the mic UI entirely. */
  voiceEnabled: boolean;
  /** Sarvam Saaras output mode; 'translit' = romanized Hinglish, best for item names. */
  sttMode: 'translit' | 'codemix' | 'transcribe' | 'translate' | 'verbatim';
  /** Cheap reasoning model id used by the proxy for tool calling. */
  reasoningModel: string;
  /** Khata chatbot (text + voice questions). Off hides the पूछें button entirely. */
  chatEnabled: boolean;
  /** A due older than this many days is shown red in the khata list. */
  overdueDays: number;
  /** Default udhari muddat (credit days) for customers without their own value. */
  defaultCreditDays: number;
  /** Shop state for GST split (CGST/SGST same-state vs IGST inter-state). */
  shopState: string;
}

export interface BillParties {
  sellerName?: string;
  customerName?: string;
  customerPhone?: string;
}

export const emptyBill = (
  number: number,
  createdAt = new Date().toISOString(),
  parties: BillParties = {},
  kind: BillKind = 'kaccha',
): Bill => ({
  number,
  createdAt,
  sellerName: parties.sellerName?.trim() || DEFAULT_SELLER_NAME,
  customerName: parties.customerName?.trim() ?? '',
  customerPhone: parties.customerPhone?.trim() ?? '',
  kind,
  lines: [],
  discountPaise: 0,
});

/** Effective kind: legacy bills without `kind` were final (पक्का) customer bills. */
export const billKindOf = (b: Bill): BillKind => (b.kind === 'kaccha' ? 'kaccha' : 'pakka');
export const isKaccha = (b: Bill): boolean => billKindOf(b) === 'kaccha';
export const isPakka = (b: Bill): boolean => billKindOf(b) === 'pakka';

export const defaultSettings: Settings = {
  shopName: DEFAULT_SELLER_NAME,
  sellerName: DEFAULT_SELLER_NAME,
  address: 'Main Market Road',
  phone: '98XXXXXXXX',
  gstin: '',
  taxPercent: 18,
  taxInclusive: true,
  billPrefix: 'EB',
  footerNote: 'धन्यवाद! फिर पधारें',
  voiceEnabled: true,
  sttMode: 'translit',
  reasoningModel: 'sarvam-105b-conversations',
  chatEnabled: true,
  overdueDays: 30,
  defaultCreditDays: 30,
  shopState: '',
};
