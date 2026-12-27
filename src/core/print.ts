import { billTotals } from './bill';
import { amountInWords, formatAmount } from './money';
import { DEFAULT_SELLER_NAME, billKindOf } from './types';
import { tr, type Lang } from '../lang';
import type { Bill, Settings } from './types';

export type ReceiptVariant = 'receipt' | 'picking';

export interface ReceiptLine {
  label: string;
  detail?: string;
  amountPaise?: number;
  /** Picking slip only: requested qty + unit, and a blank pen box for the found qty. */
  qty?: number;
  unit?: string;
  foundBox?: boolean;
}

export interface Receipt {
  shopName: string;
  /** Seller snapshot from the bill (always राजस्थान इलेक्ट्रिकल्स by default). */
  sellerLine: string;
  /** `ग्राहक: …` line, present only when a customer was entered. */
  customerLine?: string;
  address: string;
  phoneLine: string;
  billLabel: string;
  dateLabel: string;
  lines: ReceiptLine[];
  subtotalPaise: number;
  discountPaise: number;
  /** Taxable value (after discount, before tax). Always: taxable + tax = total, in both inclusive and exclusive modes. */
  taxablePaise: number;
  taxLabel: string;
  taxPaise: number;
  totalPaise: number;
  totalInWords: string;
  footer: string;
  /** 'receipt' = पक्का/customer bill with totals; 'picking' = कच्चा/गोदाम पर्ची (pen boxes, no totals). */
  variant: ReceiptVariant;
  /** 'कच्चा बिल' / 'पक्का बिल' stamp line. */
  kindLabel?: string;
  /** पक्का only: `कच्चा बिल #EB1042 के विरुद्ध` when linked. */
  sourceLine?: string;
}

/** Receipt footer: a user-entered note prints as-is; the built-in default follows the language. */
const footerOf = (settings: Settings, lang: Lang): string => {
  if (!settings.footerNote) return tr(lang, 'धन्यवाद!');
  // The built-in Hindi default follows the language; a custom note prints as entered.
  return lang === 'en' && settings.footerNote === 'धन्यवाद! फिर पधारें'
    ? tr(lang, 'धन्यवाद! फिर पधारें')
    : settings.footerNote;
};

const sellerOf = (bill: Bill, settings: Settings): string =>
  bill.sellerName?.trim() || settings.sellerName?.trim() || settings.shopName || DEFAULT_SELLER_NAME;

const partyLines = (bill: Bill, lang: Lang) => {
  const customerName = bill.customerName?.trim() ?? '';
  const customerPhone = bill.customerPhone?.trim() ?? '';
  return customerName || customerPhone
    ? tr(lang, `ग्राहक: ${[customerName, customerPhone].filter(Boolean).join(' · ')}`)
    : undefined;
};

const dateOf = (bill: Bill): string => new Date(bill.createdAt)
  .toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });

/** Pure 80mm receipt model — shared by web print today and mobile BT printing later. */
export function buildReceipt(bill: Bill, settings: Settings, lang: Lang = 'hi'): Receipt {
  const t = billTotals(bill, settings);
  // Saved bills print/AS-SAVED from their snapshot (same totals khata uses), never
  // recomputed with today's tax settings — a later settings change must not
  // rewrite an issued bill. Drafts/legacy bills without snapshots compute live.
  const totalPaise = typeof bill.totalPaise === 'number' && Number.isFinite(bill.totalPaise) ? Math.max(0, Math.round(bill.totalPaise)) : t.totalPaise;
  const taxPaise = typeof bill.taxPaise === 'number' && Number.isFinite(bill.taxPaise) ? Math.max(0, Math.round(bill.taxPaise)) : t.taxPaise;
  const taxablePaise = typeof bill.taxablePaise === 'number' && Number.isFinite(bill.taxablePaise)
    ? Math.max(0, Math.round(bill.taxablePaise))
    : Math.max(0, totalPaise - taxPaise);
  const lines: ReceiptLine[] = bill.lines.map((l) => ({
    label: `${l.brand} ${l.name}${l.model ? ` (${l.model})` : ''}`,
    detail: `${l.qty} ${l.unit} x ${formatAmount(l.ratePaise)}`,
    amountPaise: l.ratePaise * l.qty,
  }));
  const sellerLine = sellerOf(bill, settings);
  const kind = billKindOf(bill);
  return {
    shopName: sellerLine,
    sellerLine,
    customerLine: partyLines(bill, lang),
    address: settings.address,
    phoneLine: [settings.phone && tr(lang, `फ़ोन: ${settings.phone}`), settings.gstin && `GSTIN: ${settings.gstin}`].filter(Boolean).join('  '),
    billLabel: tr(lang, `बिल #${settings.billPrefix}${bill.number}`),
    dateLabel: dateOf(bill),
    lines,
    subtotalPaise: t.subtotalPaise,
    discountPaise: t.discountPaise,
    taxablePaise,
    taxLabel: settings.taxPercent > 0 ? tr(lang, `कर ${settings.taxPercent}%${settings.taxInclusive ? ' (सहित)' : ''}`) : tr(lang, "कर"),
    taxPaise,
    totalPaise,
    totalInWords: amountInWords(totalPaise),
    footer: footerOf(settings, lang),
    variant: 'receipt',
    kindLabel: kind === 'kaccha' ? tr(lang, "कच्चा बिल") : tr(lang, "पक्का बिल"),
    sourceLine: bill.sourceBillNumber
      ? tr(lang, `कच्चा बिल #${settings.billPrefix}${bill.sourceBillNumber} के विरुद्ध`)
      : undefined,
  };
}

/**
 * गोदाम पर्ची (कच्चा picking slip): a warehouse work order, NOT a payable bill.
 * Serial no. + item + REQUESTED qty large, wide blank मिला box per line for the
 * servant's pen. No rates/amounts/totals — totals zeroed so nothing on the slip
 * can be mistaken for the amount due.
 */
export function buildPickingSlip(bill: Bill, settings: Settings, lang: Lang = 'hi'): Receipt {
  const sellerLine = sellerOf(bill, settings);
  return {
    shopName: sellerLine,
    sellerLine,
    customerLine: partyLines(bill, lang),
    address: settings.address,
    phoneLine: settings.phone ? tr(lang, `फ़ोन: ${settings.phone}`) : '',
    billLabel: tr(lang, `बिल #${settings.billPrefix}${bill.number}`),
    dateLabel: dateOf(bill),
    lines: bill.lines.map((l, i) => ({
      label: `${i + 1}. ${l.brand} ${l.name}${l.model ? ` (${l.model})` : ''}`,
      detail: tr(lang, `मांगा: ${l.qty} ${l.unit}`),
      qty: l.qty,
      unit: l.unit,
      foundBox: true,
    })),
    subtotalPaise: 0,
    discountPaise: 0,
    taxablePaise: 0,
    taxLabel: '',
    taxPaise: 0,
    totalPaise: 0,
    totalInWords: '',
    footer: tr(lang, "सर्वेंट: मिला हुआ नंबर सामने वाली खाली जगह में लिखें"),
    variant: 'picking',
    kindLabel: tr(lang, "कच्चा बिल — गोदाम पर्ची"),
  };
}

/** Payment receipt (जमा रसीद): printed when the shopkeeper taps रसीद on a khata payment. */
export function buildPaymentReceipt(args: { amountPaise: number; method: string; dateISO: string; customerName: string; dueAfterPaise: number; note?: string }, settings: Settings, lang: Lang = 'hi') {
  const methodLabel = { cash: tr(lang, "नकद"), upi: 'UPI', bank: tr(lang, "बैंक"), cheque: tr(lang, "चेक") }[args.method] ?? args.method;
  return {
    shopName: settings.sellerName?.trim() || settings.shopName || DEFAULT_SELLER_NAME,
    sellerLine: settings.sellerName?.trim() || settings.shopName || DEFAULT_SELLER_NAME,
    customerLine: tr(lang, `ग्राहक: ${args.customerName}`),
    address: settings.address,
    phoneLine: [settings.phone && tr(lang, `फ़ोन: ${settings.phone}`), settings.gstin && `GSTIN: ${settings.gstin}`].filter(Boolean).join('  '),
    billLabel: tr(lang, "पेमेंट रसीद (जमा)"),
    dateLabel: new Date(args.dateISO).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }),
    lines: [
      { label: tr(lang, `उधारी जमा — ${methodLabel}${args.note ? ` (${args.note})` : ''}`), amountPaise: args.amountPaise },
      { label: args.dueAfterPaise > 0 ? tr(lang, "बाकी बचा") : tr(lang, "खाता साफ़ ✓"), amountPaise: Math.max(0, args.dueAfterPaise) },
    ],
    subtotalPaise: args.amountPaise,
    discountPaise: 0,
    taxablePaise: args.amountPaise,
    taxLabel: '',
    taxPaise: 0,
    totalPaise: args.amountPaise,
    totalInWords: amountInWords(args.amountPaise),
    footer: footerOf(settings, lang),
    variant: 'receipt' as ReceiptVariant,
    kindLabel: tr(lang, "पेमेंट रसीद"),
    sourceLine: undefined,
  } satisfies Receipt;
}

/** Kind-aware receipt for preview/print: कच्चा → picking slip, पक्का → receipt. */
export function buildDocument(bill: Bill, settings: Settings, lang: Lang = 'hi'): Receipt {
  return billKindOf(bill) === 'kaccha' ? buildPickingSlip(bill, settings, lang) : buildReceipt(bill, settings, lang);
}
