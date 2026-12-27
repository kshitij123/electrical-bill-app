import { billAmountPaise, billDateISO, dueDateOfBill } from './ledger';
import { billKindOf } from './types';
import type { Bill, Customer, Payment, Purchase, SalesReturn, Settings, SupplierPayment } from './types';
import type { LedgerEntry } from './ledger';

/**
 * Automatic-entry engine (Phase 6): the single auditable place that says which
 * khata entries an event creates. Derivation in ledger.ts remains source of truth;
 * these functions must agree with computeLedger's entries.
 */
export type PostingEvent =
  | { type: 'kaccha-saved'; bill: Bill }
  | { type: 'pakka-saved'; bill: Bill }
  | { type: 'payment-received'; payment: Payment }
  | { type: 'supplier-payment-made'; payment: SupplierPayment }
  | { type: 'purchase-recorded'; purchase: Purchase }
  | { type: 'sales-return'; ret: SalesReturn };

export function entriesForEvent(ev: PostingEvent, settings: Settings, customer?: Customer): LedgerEntry[] {
  const withBalance = (raw: Array<Omit<LedgerEntry, 'balanceAfterPaise'>>): LedgerEntry[] => {
    let balance = 0;
    return raw.map((e) => { balance += e.amountPaise; return { ...e, balanceAfterPaise: balance }; });
  };
  switch (ev.type) {
    case 'kaccha-saved':
      // Picking slip only — never a sale, never a khata entry.
      return [];
    case 'pakka-saved': {
      if (billKindOf(ev.bill) !== 'pakka') return [];
      return withBalance([{
        kind: 'bill', dateISO: billDateISO(ev.bill), label: `बिल #${ev.bill.number} (देय तिथि ${new Date(dueDateOfBill(ev.bill, customer, settings)).toLocaleDateString('en-IN')})`,
        billNumber: ev.bill.number, amountPaise: billAmountPaise(ev.bill, settings),
      }]);
    }
    case 'payment-received':
      return withBalance([{
        kind: 'payment', dateISO: ev.payment.date, label: ev.payment.note?.trim() || `पेमेंट (${ev.payment.method})`,
        amountPaise: -ev.payment.amountPaise, paymentMethod: ev.payment.method, paymentId: ev.payment.id,
      }]);
    case 'supplier-payment-made':
      return withBalance([{
        kind: 'payment', dateISO: ev.payment.date, label: ev.payment.note?.trim() || `सप्लायर पेमेंट (${ev.payment.method})`,
        amountPaise: -ev.payment.amountPaise, paymentMethod: ev.payment.method, paymentId: ev.payment.id,
      }]);
    case 'purchase-recorded':
      return withBalance([{
        kind: 'purchase', dateISO: ev.purchase.date, label: `खरीद${ev.purchase.billRef ? ` (${ev.purchase.billRef})` : ''}`,
        amountPaise: ev.purchase.totalPaise,
      }]);
    case 'sales-return':
      return withBalance([{
        kind: 'return', dateISO: ev.ret.date, label: ev.ret.note?.trim() || `वापसी${ev.ret.billNumber ? ` (बिल #${ev.ret.billNumber})` : ''}`,
        amountPaise: -ev.ret.amountPaise,
      }]);
  }
}

/** Stock deltas (per itemId) an event creates. कच्चा never moves stock; only पक्का does. */
export function stockDeltasForEvent(ev: PostingEvent): Array<{ itemId: string; qtyDelta: number }> {
  const lines = (ls: Array<{ itemId: string; qty: number }>, sign: 1 | -1) => ls.map((l) => ({ itemId: l.itemId, qtyDelta: sign * l.qty }));
  switch (ev.type) {
    case 'pakka-saved': return billKindOf(ev.bill) === 'pakka' ? lines(ev.bill.lines, -1) : [];
    case 'kaccha-saved': return [];
    case 'purchase-recorded': return lines(ev.purchase.lines, 1);
    case 'sales-return': return lines(ev.ret.lines, 1);
    default: return [];
  }
}
