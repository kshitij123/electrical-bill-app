import { billKindOf, isKaccha, isPakka } from './types';
import type { Bill, Payment, SalesReturn } from './types';

/** Stable bill identity, assigned at first save. Kind suffix keeps कच्चा/पक्का (same number) distinct. */
export function newBillId(bill: Bill, prefix = 'EB'): string {
  const stamp = String(bill.createdAt || '').replace(/[^0-9A-Za-z]/g, '');
  return `${prefix || 'EB'}-${bill.number}-${stamp}-${billKindOf(bill)}`;
}

/** Insert a saved bill, or replace the existing record with the same id (never duplicate). */
export function upsertBillInto(list: Bill[], bill: Bill): Bill[] {
  if (!bill.id) return [bill, ...list];
  const idx = list.findIndex((b) => b.id === bill.id);
  if (idx < 0) return [bill, ...list];
  return list.map((b, i) => (i === idx ? bill : b));
}

/** Newest first by save time (falling back to creation time), then bill number; पक्का before its कच्चा. */
export function sortBills(list: Bill[]): Bill[] {
  return [...list].sort((a, b) => {
    const at = Date.parse(a.savedAt || a.createdAt) || 0;
    const bt = Date.parse(b.savedAt || b.createdAt) || 0;
    if (bt !== at) return bt - at;
    if (b.number !== a.number) return b.number - a.number;
    return (billKindOf(b) === 'pakka' ? 1 : 0) - (billKindOf(a) === 'pakka' ? 1 : 0);
  });
}

/** Parse a typed/spoken कच्चा reference ("EB1042", "#1042", "1042") to a bill number, else null. */
export function parseBillReference(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  if (typeof v !== 'string') return null;
  const m = v.replace(/\s+/g, '').match(/(\d{1,8})/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The कच्चा bill for a number (there is at most one official कच्चा per number). */
export function findKacchaByNumber(list: Bill[], ref: unknown): Bill | null {
  const n = parseBillReference(ref);
  if (n === null) return null;
  const hit = list.find((b) => b.number === n && isKaccha(b));
  // A legacy/migrated bill carries no kind history — treat a sole same-number record as findable only via explicit kaccha.
  return hit ?? null;
}

/**
 * Source bill for a पक्का lookup by number: the explicit कच्चा bill if present,
 * otherwise the ORIGINAL bill for that number — a legacy bill saved before the
 * कच्चा/पक्का feature existed (migrated to kind 'pakka', no sourceBillId). A
 * पक्का that itself points at a कच्चा (sourceBillId set) is never a source.
 * This is why a pre-feature saved bill like EB1045 must be findable here even
 * though `findKacchaByNumber` (explicit कच्चा only) misses it.
 */
export function findSourceBillByNumber(list: Bill[], ref: unknown): Bill | null {
  const n = parseBillReference(ref);
  if (n === null) return null;
  return list.find((b) => b.number === n && isKaccha(b))
    ?? list.find((b) => b.number === n && !b.sourceBillId && !b.referenceBillNumber)
    ?? null;
}

/** The (single) पक्का bill linked to a कच्चा bill, via either link direction, else null. */
export function findPakkaFor(list: Bill[], kaccha: Bill): Bill | null {
  if (!kaccha.id) return null;
  return list.find((b) => billKindOf(b) === 'pakka' && (b.sourceBillId === kaccha.id || kaccha.pakkaBillId === b.id)) ?? null;
}

/** Servant gate: a पक्का may only be started once the servant-return is confirmed (or already completed). */
export function isPakkaGateOpen(kaccha: Bill): boolean {
  return kaccha.warehouseState === 'returned' || kaccha.warehouseState === 'completed' || Boolean(kaccha.servantReturnedAt);
}

/**
 * Clone a कच्चा bill into a fresh पक्का draft: SAME number, new identity at save,
 * links set, lines copied at requested quantities with the कच्चा snapshot rates
 * (shopkeeper then edits down to actually-found quantities).
 */
export function cloneForPakka(kaccha: Bill): Bill {
  return {
    number: kaccha.number,
    createdAt: new Date().toISOString(),
    sellerName: kaccha.sellerName,
    customerName: kaccha.customerName ?? '',
    customerPhone: kaccha.customerPhone ?? '',
    // Carry the khata identity across: resolving again from free-text
    // name/phone at पक्का save could create a duplicate master when the
    // snapshot spelling differs from the master name.
    customerId: kaccha.customerId,
    kind: 'pakka',
    sourceBillId: kaccha.id,
    sourceBillNumber: kaccha.number,
    lines: kaccha.lines.map((l) => ({ ...l })),
    discountPaise: kaccha.discountPaise,
  };
}

/** Mark the कच्चा bill completed + back-linked to its पक्का (returns a new list). */
export function markKacchaCompleted(list: Bill[], pakka: Bill): Bill[] {
  if (!pakka.sourceBillId) return list;
  return list.map((b) => (b.id === pakka.sourceBillId
    ? { ...b, warehouseState: 'completed' as const, pakkaBillId: pakka.id }
    : b));
}

export interface BillStoreData {
  bills: Bill[];
  payments: Payment[];
  returns: SalesReturn[];
}

export interface BillCascadeResult extends BillStoreData {
  /** Ids of bills removed by this call (target + cascaded linked पक्का, if any). */
  deletedBillIds: string[];
  /** Payments kept, but whose `billId` link to a removed bill was cleared (cash stays in khata, settles FIFO). */
  unlinkedPaymentIds: string[];
  /** वापसी / credit notes removed because their bill is gone. */
  deletedReturnIds: string[];
  /** Surviving bills whose कच्चा↔पक्का cross-link pointed at a removed bill and was cleared. */
  unlinkedBillIds: string[];
}

/**
 * Clear कच्चा↔पक्का cross-links that point at bills no longer in the list.
 * A कच्चा left `completed` by a पक्का that no longer exists falls back to
 * `returned` (gate already passed) or `sent` (never confirmed), so a fresh
 * पक्का can be made for it instead of it being stuck completed forever.
 */
function cleanSurvivorLinks(bills: Bill[]): { bills: Bill[]; unlinkedBillIds: string[] } {
  const ids = new Set(bills.map((b) => b.id).filter(Boolean));
  const unlinkedBillIds: string[] = [];
  const cleaned = bills.map((b) => {
    let next = b;
    if (b.pakkaBillId && !ids.has(b.pakkaBillId)) {
      next = { ...next, pakkaBillId: undefined };
      if (next.warehouseState === 'completed') {
        next = { ...next, warehouseState: next.servantReturnedAt ? 'returned' as const : 'sent' as const };
      }
    }
    if (b.sourceBillId && !ids.has(b.sourceBillId)) {
      next = { ...next, sourceBillId: undefined };
    }
    if (next !== b && b.id) unlinkedBillIds.push(b.id);
    return next;
  });
  return { bills: cleaned, unlinkedBillIds };
}

/**
 * Heal references left dangling by past plain bill deletions: bill cross-links,
 * payment `billId`s and वापसी rows whose bill no longer exists. A वापसी with
 * neither bill id nor number cannot be proven orphaned and is kept.
 * Derived views (ledger, stock, GST, day-book) need no cleanup — they are
 * recomputed from the surviving bills/payments/returns on every read.
 */
export function pruneOrphanedBillLinks(data: BillStoreData): BillCascadeResult {
  const { bills, unlinkedBillIds } = cleanSurvivorLinks(data.bills);
  const billIds = new Set(bills.map((b) => b.id).filter(Boolean));
  const pakkaNumbers = new Set(bills.filter(isPakka).map((b) => b.number));
  const unlinkedPaymentIds: string[] = [];
  const payments = data.payments.map((p) => {
    if (p.billId && !billIds.has(p.billId)) {
      unlinkedPaymentIds.push(p.id);
      return { ...p, billId: undefined };
    }
    return p;
  });
  const deletedReturnIds: string[] = [];
  const returns = data.returns.filter((r) => {
    const orphaned = r.billId
      ? !billIds.has(r.billId)
      : r.billNumber != null && !pakkaNumbers.has(r.billNumber);
    if (orphaned) deletedReturnIds.push(r.id);
    return !orphaned;
  });
  return { bills, payments, returns, deletedBillIds: [], unlinkedPaymentIds, deletedReturnIds, unlinkedBillIds };
}

/**
 * Delete a bill WITH its Bizi-style fallout cleaned up. Rules:
 * - कच्चा delete → its linked पक्का (one pair per number) is deleted too.
 * - पक्का delete → the कच्चा survives, unlinked and back in the queue.
 * - वापसी (credit notes) against a deleted पक्का are removed — their khata
 *   credit and stock-in were derived from that bill, so they must not outlive it.
 * - Payments against a deleted bill are KEPT (cash was really received) with
 *   the link cleared; `computeLedger` then settles them FIFO / as advance.
 * - The bill's own ledger entry, stock-out, GST line and day-book sale are
 *   derived from the bills list, so removing the bill removes them everywhere.
 */
export function deleteBillCascade(data: BillStoreData, billId: string): BillCascadeResult {
  const target = data.bills.find((b) => b.id === billId);
  if (!target?.id) {
    return { ...data, deletedBillIds: [], unlinkedPaymentIds: [], deletedReturnIds: [], unlinkedBillIds: [] };
  }
  const deleted = new Set<string>([target.id]);
  if (isKaccha(target)) {
    const pakka = findPakkaFor(data.bills, target);
    if (pakka?.id) deleted.add(pakka.id);
  }
  const survivors = data.bills.filter((b) => !deleted.has(b.id ?? ''));
  const pruned = pruneOrphanedBillLinks({ bills: survivors, payments: data.payments, returns: data.returns });
  return { ...pruned, deletedBillIds: [...deleted] };
}

/**
 * Search the common Bills place by bill number (`1042` / `EB1042`), customer or
 * seller name, kind (`कच्चा`/`पक्का`/`kaccha`/`pakka`), or date
 * (`27-12-2026`, `2026-12-27`, `27 Dec` all work).
 */
export function filterBills(list: Bill[], query: string): Bill[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return sortBills(list);
  return sortBills(list).filter((b) => {
    const d = new Date(b.savedAt || b.createdAt);
    const dates = Number.isNaN(d.getTime()) ? [] : [
      d.toISOString().slice(0, 10),
      d.toLocaleDateString('en-IN'),
      d.toLocaleDateString('en-IN', { day: '2-digit' }),
      d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).toLowerCase(),
      d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }).toLowerCase(),
    ];
    const kindWords = billKindOf(b) === 'kaccha'
      ? 'kaccha कच्चा गोदाम पर्ची picking'
      : 'pakka पक्का final';
    const haystack = [
      String(b.number),
      b.id ?? '',
      b.customerName ?? '',
      b.sellerName ?? '',
      kindWords,
      b.sourceBillNumber ? String(b.sourceBillNumber) : '',
      b.warehouseState ?? '',
      ...dates,
    ].join(' ').toLowerCase();
    // Also match de-dashed text so "EB1043" finds id "EB-1043-…".
    const compact = haystack.replace(/-/g, '');
    return q.split(' ').every((tok) => {
      const t = tok.replace(/[^\p{L}\p{M}\p{N}-]/gu, ''); // \p{M}: Devanagari vowel signs (पक्का) are combining marks
      return t === '' || haystack.includes(t) || compact.includes(t);
    });
  });
}
