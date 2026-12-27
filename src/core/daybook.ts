import { billAmountPaise, billDateISO } from './ledger';
import { isPakka } from './types';
import type { Bill, Expense, Payment, Purchase, SalesReturn, Settings, SupplierPayment } from './types';

export interface DayBook {
  dateISO: string; // YYYY-MM-DD local
  openingCashPaise: number;
  collectionsInPaise: number; // customer payments received that day
  supplierPaidPaise: number; // paid out to suppliers that day
  expensesPaise: number; // nikasi / shop expense that day
  closingCashPaise: number;
  salesPaise: number; // pakka sales that day (mostly udhari - memo)
  returnsPaise: number;
  purchasesPaise: number; // credit purchases that day (memo)
  collectionsList: Payment[];
  supplierPaymentsList: SupplierPayment[];
  expensesList: Expense[];
}

const dayOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const localDayISO = (d = new Date()) => dayOf(d.toISOString());

/**
 * Derived cash book: opening = all cash movements before the day (collections − supplier payments − expenses).
 * Sales/purchases on udhari are memo lines, they never touch cash until paid.
 */
export function computeDayBook(dateISO: string, data: {
  bills: Bill[]; payments: Payment[]; supplierPayments: SupplierPayment[];
  purchases: Purchase[]; returns: SalesReturn[]; expenses: Expense[];
}, settings: Settings): DayBook {
  const before = (iso: string) => dayOf(iso) < dateISO;
  const onDay = (iso: string) => dayOf(iso) === dateISO;
  const openingCashPaise =
    data.payments.filter((p) => before(p.date)).reduce((s, p) => s + p.amountPaise, 0)
    - data.supplierPayments.filter((p) => before(p.date)).reduce((s, p) => s + p.amountPaise, 0)
    - data.expenses.filter((e) => before(e.date)).reduce((s, e) => s + e.amountPaise, 0);
  const collectionsList = data.payments.filter((p) => onDay(p.date));
  const supplierPaymentsList = data.supplierPayments.filter((p) => onDay(p.date));
  const expensesList = data.expenses.filter((e) => onDay(e.date));
  const collectionsInPaise = collectionsList.reduce((s, p) => s + p.amountPaise, 0);
  const supplierPaidPaise = supplierPaymentsList.reduce((s, p) => s + p.amountPaise, 0);
  const expensesPaise = expensesList.reduce((s, e) => s + e.amountPaise, 0);
  return {
    dateISO, openingCashPaise, collectionsInPaise, supplierPaidPaise, expensesPaise,
    closingCashPaise: openingCashPaise + collectionsInPaise - supplierPaidPaise - expensesPaise,
    salesPaise: data.bills.filter((b) => isPakka(b) && onDay(billDateISO(b))).reduce((s, b) => s + billAmountPaise(b, settings), 0),
    returnsPaise: data.returns.filter((r) => onDay(r.date)).reduce((s, r) => s + r.amountPaise, 0),
    purchasesPaise: data.purchases.filter((p) => onDay(p.date)).reduce((s, p) => s + p.totalPaise, 0),
    collectionsList, supplierPaymentsList, expensesList,
  };
}
