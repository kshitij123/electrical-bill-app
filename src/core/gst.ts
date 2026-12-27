import { billTotals } from './bill';
import { billBelongsToCustomer } from './customers';
import { billAmountPaise, billDateISO } from './ledger';
import { isPakka } from './types';
import type { Bill, Customer, Settings } from './types';

export interface GstRow {
  billNumber: number;
  dateISO: string;
  customerName: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  totalPaise: number;
  stateUnknown: boolean;
}

/** Sales GST register rows (पक्का only). Tax split: same-state → CGST+SGST halves, other state → IGST. Unknown state → all IGST with flag, never guessed silently. */
export function buildGstRegister(bills: Bill[], customers: Customer[], settings: Settings): GstRow[] {
  const shopState = (settings.shopState ?? '').trim().toLowerCase();
  return bills.filter(isPakka)
    .sort((a, b) => (billDateISO(a) < billDateISO(b) ? -1 : 1))
    .map((b) => {
      const snap = typeof b.taxablePaise === 'number' && typeof b.taxPaise === 'number';
      const t = snap ? { taxablePaise: b.taxablePaise as number, taxPaise: b.taxPaise as number } : billTotals(b, settings);
      const cust = customers.find((c) => billBelongsToCustomer(b, c));
      const custState = (cust?.state ?? '').trim().toLowerCase();
      const stateUnknown = !custState || !shopState;
      const interState = !stateUnknown && custState !== shopState;
      const taxPaise = t.taxPaise;
      return {
        billNumber: b.number,
        dateISO: billDateISO(b),
        customerName: b.customerName?.trim() || cust?.name || '',
        taxablePaise: t.taxablePaise,
        cgstPaise: interState ? 0 : Math.floor(taxPaise / 2),
        sgstPaise: interState ? 0 : taxPaise - Math.floor(taxPaise / 2),
        igstPaise: interState ? taxPaise : 0,
        taxPaise,
        totalPaise: billAmountPaise(b, settings),
        stateUnknown,
      };
    });
}

export function gstTotals(rows: GstRow[]) {
  return rows.reduce((s, r) => ({
    taxablePaise: s.taxablePaise + r.taxablePaise,
    cgstPaise: s.cgstPaise + r.cgstPaise,
    sgstPaise: s.sgstPaise + r.sgstPaise,
    igstPaise: s.igstPaise + r.igstPaise,
    taxPaise: s.taxPaise + r.taxPaise,
  }), { taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, taxPaise: 0 });
}
