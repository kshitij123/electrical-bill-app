import { billBelongsToCustomer, nameMatchScore } from './customers';
import { billAmountPaise, billDateISO, computeLedger, computeSupplierLedger, ageingForLedger } from './ledger';
import { computeDayBook, localDayISO } from './daybook';
import { buildGstRegister, gstTotals } from './gst';
import { computeStock } from './stock';
import { formatINR } from './money';
import { isKaccha, isPakka } from './types';
import { tr, type Lang } from '../lang';
import type { Bill, Customer, Item, Payment, Settings } from './types';

export type ChatIntent = 'sales' | 'customer_balance' | 'customer_sales' | 'top_items' | 'collections' | 'top_dues' | 'supplier_dues' | 'stock' | 'low_stock' | 'day_book' | 'ageing' | 'gst_collected'
  | 'shop_summary' | 'sales_compare' | 'clear_customers' | 'advances' | 'pending_kaccha' | 'pending_pakka'
  | 'bills_today' | 'last_bill' | 'bill_detail' | 'customer_last_payment' | 'dead_stock' | 'out_stock'
  | 'purchases_period' | 'expenses_period' | 'returns_period' | 'collectable_period';
export type ChatPeriod = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'last_month' | 'all' | 'custom';

export interface ChatQuery {
  intent: ChatIntent;
  customerId?: string;
  customerName?: string;
  brand?: string;
  category?: string;
  itemQuery?: string;
  period: ChatPeriod;
  fromISO?: string;
  toISO?: string;
  /** Specific bill number asked about (bill_detail / last_bill follow-ups). */
  billNumber?: number;
}

export interface ChatBreakdownRow { label: string; qty: number; amountPaise: number; billNumber?: number; dateISO?: string; }

export interface ChatAnswer {
  query: ChatQuery;
  headline: string;
  qty: number;
  amountPaise: number;
  paidPaise: number;
  duePaise: number;
  advancePaise: number;
  billCount: number;
  breakdown: ChatBreakdownRow[];
  billNumbers: number[];
  candidates: Customer[]; // non-empty when the customer name was ambiguous
  customer?: Customer;
  periodLabel: string;
}

export interface ChatData {
  bills: Bill[]; customers: Customer[]; payments: Payment[]; items: Item[];
  suppliers?: import('./types').Supplier[];
  purchases?: import('./types').Purchase[];
  supplierPayments?: import('./types').SupplierPayment[];
  returns?: import('./types').SalesReturn[];
  stockAdjustments?: import('./types').StockAdjustment[];
  expenses?: import('./types').Expense[];
}

export function periodRange(period: ChatPeriod, now = new Date(), fromISO?: string, toISO?: string, lang: Lang = 'hi'): { from: Date; to: Date; label: string } {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = startOfDay(now);
  switch (period) {
    case 'today': return { from: today, to: new Date(today.getTime() + 86400000), label: tr(lang, "आज") };
    case 'yesterday': { const f = new Date(today.getTime() - 86400000); return { from: f, to: today, label: tr(lang, "कल") }; }
    case 'this_week': { const f = new Date(today.getTime() - ((today.getDay() + 6) % 7) * 86400000); return { from: f, to: new Date(f.getTime() + 7 * 86400000), label: tr(lang, "इस हफ़्ते") }; }
    case 'this_month': { const f = new Date(today.getFullYear(), today.getMonth(), 1); return { from: f, to: new Date(today.getFullYear(), today.getMonth() + 1, 1), label: tr(lang, "इस महीने") }; }
    case 'last_month': { const f = new Date(today.getFullYear(), today.getMonth() - 1, 1); return { from: f, to: new Date(today.getFullYear(), today.getMonth(), 1), label: tr(lang, "पिछले महीने") }; }
    case 'custom': {
      const from = fromISO ? new Date(fromISO) : new Date(0);
      const to = toISO ? new Date(toISO) : new Date(now.getTime() + 86400000);
      return { from: Number.isNaN(from.getTime()) ? new Date(0) : from, to: Number.isNaN(to.getTime()) ? new Date(now.getTime() + 86400000) : to, label: tr(lang, "चुनी हुई अवधि") };
    }
    default: return { from: new Date(0), to: new Date(now.getTime() + 86400000), label: tr(lang, "सब समय") };
  }
}

const inRange = (iso: string, from: Date, to: Date) => { const t = Date.parse(iso); return t >= from.getTime() && t < to.getTime(); };

function resolveCustomer(data: ChatData, q: ChatQuery): { customer?: Customer; candidates: Customer[] } {
  if (q.customerId) {
    const c = data.customers.find((x) => x.id === q.customerId);
    if (c) return { customer: c, candidates: [] };
  }
  if (!q.customerName?.trim()) return { candidates: [] };
  const scored = data.customers
    .map((c) => ({ c, s: Math.max(nameMatchScore(q.customerName as string, c.name), ...c.aliases.map((a) => nameMatchScore(q.customerName as string, a))) }))
    .filter((r) => r.s >= 40)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return { candidates: [] };
  const top = scored[0];
  // Ambiguous when a second customer scores nearly as well and differently.
  if (scored.length > 1 && scored[1].s >= top.s - 10 && top.s < 100) {
    return { candidates: scored.slice(0, 4).map((r) => r.c) };
  }
  return { customer: top.c, candidates: [] };
}

const lineMatches = (b: Bill['lines'][number], q: ChatQuery, itemsById: Map<string, Item>): boolean => {
  if (q.brand && b.brand.toLowerCase() !== q.brand.toLowerCase() && !(itemsById.get(b.itemId)?.brand.toLowerCase() === q.brand.toLowerCase())) return false;
  if (q.category) {
    const cat = b.category || itemsById.get(b.itemId)?.category || '';
    if (cat.toLowerCase() !== q.category.toLowerCase()) return false;
  }
  if (q.itemQuery) {
    const hay = `${b.brand} ${b.name} ${b.model} ${b.category ?? ''} ${(itemsById.get(b.itemId)?.aliases ?? []).join(' ')}`.toLowerCase();
    const needle = q.itemQuery.toLowerCase();
    if (!hay.includes(needle) && nameMatchScore(q.itemQuery, `${b.brand} ${b.name}`) < 40) return false;
  }
  return true;
};

export function answerQuery(q: ChatQuery, data: ChatData, settings: Settings, now = new Date(), lang: Lang = 'hi'): ChatAnswer {
  const { from, to, label } = periodRange(q.period, now, q.fromISO, q.toISO, lang);
  const itemsById = new Map(data.items.map((i) => [i.id, i]));
  const { customer, candidates } = resolveCustomer(data, q);
  const base: Omit<ChatAnswer, 'headline' | 'breakdown'> = {
    query: q, qty: 0, amountPaise: 0, paidPaise: 0, duePaise: 0, advancePaise: 0,
    billCount: 0, billNumbers: [], candidates, customer, periodLabel: label,
  };
  if (candidates.length) {
    return { ...base, breakdown: [], headline: tr(lang, `“${q.customerName}” से कई ग्राहक मिलते हैं — नीचे से चुनें:`) };
  }

  const scopedBills = data.bills.filter((b) => {
    if (!isPakka(b)) return false;
    if (!inRange(billDateISO(b), from, to)) return false;
    if (customer && !billBelongsToCustomer(b, customer)) return false;
    // Named a customer but none resolved confidently: match bills by fuzzy name snapshot.
    if (!customer && q.customerName) return nameMatchScore(q.customerName, b.customerName ?? '') >= 40;
    return true;
  }).sort((a, b) => (billDateISO(a) < billDateISO(b) ? -1 : 1));

  // Line-level sums (brand/category/item filters applied per line).
  let qty = 0; let lineAmount = 0;
  const perBill = new Map<number, ChatBreakdownRow>();
  const perItem = new Map<string, ChatBreakdownRow>();
  const matchedBills: Bill[] = [];
  for (const b of scopedBills) {
    let bQty = 0; let bAmt = 0;
    for (const l of b.lines) {
      if (!lineMatches(l, q, itemsById)) continue;
      bQty += l.qty; bAmt += l.ratePaise * l.qty;
      const key = l.itemId;
      const row = perItem.get(key) ?? { label: `${l.brand} ${l.name}${l.model ? ` (${l.model})` : ''}`, qty: 0, amountPaise: 0 };
      row.qty += l.qty; row.amountPaise += l.ratePaise * l.qty;
      perItem.set(key, row);
    }
    if (bQty > 0 || (!q.brand && !q.category && !q.itemQuery)) {
      matchedBills.push(b);
      qty += bQty;
      // Bill total for unfiltered questions; line sum for filtered ones.
      const amt = (!q.brand && !q.category && !q.itemQuery) ? billAmountPaise(b, settings) : bAmt;
      lineAmount += amt;
      if (amt > 0 || bQty > 0) perBill.set(b.number, { label: tr(lang, `बिल #${b.number}`), qty: bQty, amountPaise: amt, billNumber: b.number, dateISO: billDateISO(b) });
    }
  }

  const paymentsInPeriod = data.payments.filter((p) => inRange(p.date, from, to) && (!customer || p.customerId === customer.id));
  const collected = paymentsInPeriod.reduce((s, p) => s + p.amountPaise, 0);

  let headline = '';
  let breakdown: ChatBreakdownRow[] = [...perBill.values()].sort((a, b2) => (b2.dateISO ?? '') < (a.dateISO ?? '') ? -1 : 1);
  let amountPaise = lineAmount;
  let paidPaise = 0; let duePaise = 0; let advancePaise = 0;

  if (q.intent === 'top_items') {
    breakdown = [...perItem.values()].sort((a, b) => b.amountPaise - a.amountPaise).slice(0, 10);
    headline = tr(lang, `${label} सबसे ज़्यादा बिकने वाला सामान:`);
  } else if (q.intent === 'collections') {
    amountPaise = collected;
    breakdown = paymentsInPeriod.map((p) => ({
      label: `${data.customers.find((c) => c.id === p.customerId)?.name ?? tr(lang, "ग्राहक")} — ${p.method}`,
      qty: 0, amountPaise: p.amountPaise, dateISO: p.date,
    })).sort((a, b) => (b.dateISO ?? '') < (a.dateISO ?? '') ? -1 : 1);
    headline = tr(lang, `${label} कुल वसूली ${formatINR(collected)} (${paymentsInPeriod.length} पेमेंट)`);
  } else if (q.intent === 'top_dues') {
    const dues = data.customers.map((c) => computeLedger(c, data.bills, data.payments, settings, data.returns ?? []))
      .filter((l) => l.duePaise > 0)
      .sort((a, b) => b.duePaise - a.duePaise)
      .slice(0, 10);
    breakdown = dues.map((l) => ({ label: l.customer.name, qty: 0, amountPaise: l.duePaise }));
    amountPaise = dues.reduce((s, l) => s + l.duePaise, 0);
    headline = tr(lang, `कुल बाकी उधारी ${formatINR(amountPaise)} — ${dues.length} ग्राहक`);
  } else if (customer && (q.intent === 'customer_balance' || q.intent === 'customer_sales')) {
    const l = computeLedger(customer, data.bills, data.payments, settings, data.returns ?? []);
    paidPaise = l.totalPaidPaise; duePaise = l.duePaise; advancePaise = l.advancePaise;
    if (q.intent === 'customer_balance') {
      headline = duePaise > 0
        ? tr(lang, `${customer.name} पर ${formatINR(duePaise)} बाकी है (कुल खरीदा ${formatINR(l.totalBoughtPaise)}, जमा ${formatINR(l.totalPaidPaise)})`)
        : advancePaise > 0
          ? tr(lang, `${customer.name} का कोई बाकी नहीं — ${formatINR(advancePaise)} एडवांस जमा है`)
          : tr(lang, `${customer.name} का खाता साफ़ है — कोई बाकी नहीं`);
    } else {
      headline = tr(lang, `${label} ${customer.name} को ${formatINR(amountPaise)} का सामान दिया (${qty} items, ${matchedBills.length} बिल)`);
    }
  } else if (q.intent === 'supplier_dues' || q.intent === 'stock' || q.intent === 'low_stock' || q.intent === 'day_book' || q.intent === 'ageing' || q.intent === 'gst_collected'
    || q.intent === 'shop_summary' || q.intent === 'sales_compare' || q.intent === 'clear_customers' || q.intent === 'advances'
    || q.intent === 'pending_kaccha' || q.intent === 'pending_pakka' || q.intent === 'bills_today' || q.intent === 'last_bill'
    || q.intent === 'bill_detail' || q.intent === 'customer_last_payment' || q.intent === 'dead_stock' || q.intent === 'out_stock'
    || q.intent === 'purchases_period' || q.intent === 'expenses_period' || q.intent === 'returns_period' || q.intent === 'collectable_period') {
    return answerNewIntent(q, data, settings, now, label, lang, customer);
  } else if (q.intent === 'customer_balance' && !customer && !candidates.length) {
    return { ...base, breakdown: [], headline: tr(lang, "किस ग्राहक का बाकी पूछना है? नाम बताकर पूछें — जैसे: Ramesh ka baki?") };
  } else if ((q.intent === 'customer_balance' || q.intent === 'customer_sales') && q.customerName && !customer) {
    return { ...base, breakdown: [], headline: tr(lang, `“${q.customerName}” नाम का ग्राहक नहीं मिला — सही नाम लिखकर पूछें।`) };
  } else {
    const who = customer ? tr(lang, `${customer.name} को `) : '';
    const what = q.brand ? tr(lang, `${q.brand} का `) : q.category ? tr(lang, `${q.category} का `) : '';
    headline = tr(lang, `${label} ${who}${what}कुल बिक्री ${formatINR(amountPaise)} — ${qty} items, ${matchedBills.length} बिल`);
    if (customer) {
      const l = computeLedger(customer, data.bills, data.payments, settings, data.returns ?? []);
      paidPaise = l.totalPaidPaise; duePaise = l.duePaise; advancePaise = l.advancePaise;
    }
  }

  return {
    ...base, headline, qty, amountPaise, paidPaise, duePaise, advancePaise,
    billCount: matchedBills.length,
    billNumbers: matchedBills.map((b) => b.number),
    breakdown,
  };
}

// --- AI-agent intents (Ask bot: answers from the complete shop data) ------------

function answerAgentIntent(q: ChatQuery, data: ChatData, settings: Settings, now: Date, label: string, lang: Lang, customer: Customer | undefined, base: ChatAnswer): ChatAnswer {
  const { from, to } = periodRange(q.period, now, q.fromISO, q.toISO, lang);
  const pakka = data.bills.filter(isPakka);
  const sumPakka = (bills: Bill[]) => bills.reduce((s, b) => s + billAmountPaise(b, settings), 0);
  const inP = (iso: string) => inRange(iso, from, to);
  const F = formatINR;

  if (q.intent === 'shop_summary') {
    const t = periodRange('today', now, undefined, undefined, lang);
    const todaySales = sumPakka(pakka.filter((b) => inRange(billDateISO(b), t.from, t.to)));
    const todayColl = data.payments.filter((p) => inRange(p.date, t.from, t.to)).reduce((s, p) => s + p.amountPaise, 0);
    const outstanding = data.customers.reduce((s, c) => s + computeLedger(c, data.bills, data.payments, settings, data.returns ?? []).duePaise, 0);
    const pendingK = data.bills.filter((b) => isKaccha(b) && !b.pakkaBillId && !b.servantReturnedAt && b.warehouseState !== 'returned' && b.warehouseState !== 'completed').length;
    const stock = computeStock(data.items, { bills: data.bills, purchases: data.purchases ?? [], returns: data.returns ?? [], adjustments: data.stockAdjustments ?? [] });
    const low = [...stock.values()].filter((s) => s.low).length;
    return {
      ...base, amountPaise: todaySales, paidPaise: todayColl, duePaise: outstanding,
      breakdown: [
        { label: tr(lang, "आज की बिक्री"), qty: 0, amountPaise: todaySales },
        { label: tr(lang, "आज वसूली"), qty: 0, amountPaise: todayColl },
        { label: tr(lang, "कुल बाकी उधारी"), qty: 0, amountPaise: outstanding },
        { label: tr(lang, "गोदाम में कच्चे बिल"), qty: pendingK, amountPaise: 0 },
        { label: tr(lang, "कम स्टॉक सामान"), qty: low, amountPaise: 0 },
      ],
      headline: tr(lang, `आज बिक्री ${F(todaySales)} · वसूली ${F(todayColl)} · कुल उधारी ${F(outstanding)} · गोदाम में ${pendingK} कच्चे बिल · कम स्टॉक ${low}`),
    };
  }
  if (q.intent === 'sales_compare') {
    const thisM = periodRange('this_month', now, undefined, undefined, lang);
    const lastM = periodRange('last_month', now, undefined, undefined, lang);
    const cur = sumPakka(pakka.filter((b) => inRange(billDateISO(b), thisM.from, thisM.to)));
    const prev = sumPakka(pakka.filter((b) => inRange(billDateISO(b), lastM.from, lastM.to)));
    const diff = cur - prev;
    return {
      ...base, amountPaise: cur,
      breakdown: [
        { label: tr(lang, "इस महीने"), qty: 0, amountPaise: cur },
        { label: tr(lang, "पिछले महीने"), qty: 0, amountPaise: prev },
        { label: tr(lang, "फर्क"), qty: 0, amountPaise: diff },
      ],
      headline: diff >= 0
        ? tr(lang, `इस महीने ${F(cur)} — पिछले महीने से ${F(diff)} ज़्यादा`)
        : tr(lang, `इस महीने ${F(cur)} — पिछले महीने से ${F(-diff)} कम`),
    };
  }
  if (q.intent === 'clear_customers') {
    const cleared = data.customers.map((c) => computeLedger(c, data.bills, data.payments, settings, data.returns ?? []))
      .filter((l) => l.duePaise === 0 && (l.bills.length > 0 || l.payments.length > 0 || l.openingPaise !== 0));
    return {
      ...base, qty: cleared.length,
      breakdown: cleared.map((l) => ({ label: l.customer.name, qty: l.bills.length, amountPaise: l.totalPaidPaise })),
      headline: tr(lang, `खाता साफ़ ग्राहक: ${cleared.length} (बाकी ₹0)`),
    };
  }
  if (q.intent === 'advances') {
    const adv = data.customers.map((c) => computeLedger(c, data.bills, data.payments, settings, data.returns ?? []))
      .filter((l) => l.advancePaise > 0).sort((x, y) => y.advancePaise - x.advancePaise);
    const total = adv.reduce((s, l) => s + l.advancePaise, 0);
    return {
      ...base, amountPaise: total, advancePaise: total,
      breakdown: adv.map((l) => ({ label: l.customer.name, qty: 0, amountPaise: l.advancePaise })),
      headline: tr(lang, `ग्राहकों का कुल एडवांस ${F(total)} (${adv.length} ग्राहक)`),
    };
  }
  if (q.intent === 'pending_kaccha' || q.intent === 'pending_pakka') {
    const hasPakka = (k: Bill) => data.bills.some((b) => isPakka(b) && (b.sourceBillId === k.id || (b.sourceBillNumber === k.number) || b.number === k.number));
    const gateOpen = (k: Bill) => k.warehouseState === 'returned' || k.warehouseState === 'completed' || Boolean(k.servantReturnedAt);
    const list = data.bills.filter(isKaccha).filter((k) => !hasPakka(k) && !k.pakkaBillId)
      .filter((k) => (q.intent === 'pending_pakka' ? gateOpen(k) : !gateOpen(k)))
      .sort((a, b) => billDateISO(a) < billDateISO(b) ? -1 : 1);
    return {
      ...base, qty: list.reduce((s, k) => s + k.lines.reduce((x, l) => x + l.qty, 0), 0),
      billCount: list.length, billNumbers: list.map((b) => b.number),
      breakdown: list.map((b) => ({ label: tr(lang, `बिल #${b.number}`) + (b.customerName ? ` — ${b.customerName}` : ''), qty: b.lines.reduce((s, l) => s + l.qty, 0), amountPaise: billAmountPaise(b, settings), billNumber: b.number, dateISO: billDateISO(b) })),
      headline: q.intent === 'pending_pakka'
        ? tr(lang, `सर्वेंट लौट आया, पक्का बनना बाकी: ${list.length} कच्चे बिल`)
        : tr(lang, `गोदाम में फँसे कच्चे बिल (सर्वेंट लौटना बाकी): ${list.length}`),
    };
  }
  if (q.intent === 'bills_today') {
    const t = periodRange('today', now, undefined, undefined, lang);
    const list = data.bills.filter((b) => inRange(billDateISO(b), t.from, t.to)).sort((a, b) => billDateISO(a) < billDateISO(b) ? -1 : 1);
    const p = list.filter(isPakka).length; const k = list.length - p;
    return {
      ...base, amountPaise: sumPakka(list.filter(isPakka)), billCount: list.length, billNumbers: list.map((b) => b.number),
      breakdown: list.map((b) => ({ label: `${tr(lang, isKaccha(b) ? "कच्चा" : "पक्का")} #${b.number}${b.customerName ? ` — ${b.customerName}` : ''}`, qty: b.lines.reduce((s, l) => s + l.qty, 0), amountPaise: isPakka(b) ? billAmountPaise(b, settings) : 0, billNumber: b.number, dateISO: billDateISO(b) })),
      headline: tr(lang, `आज ${list.length} बिल बने (${p} पक्के, ${k} कच्चे)`),
    };
  }
  if (q.intent === 'last_bill') {
    const latest = [...data.bills].sort((a, b) => (billDateISO(b) < billDateISO(a) ? -1 : 1))[0];
    if (!latest) return { ...base, headline: tr(lang, "अभी कोई बिल नहीं बना है।") };
    return {
      ...base, amountPaise: isPakka(latest) ? billAmountPaise(latest, settings) : 0, billCount: 1, billNumbers: [latest.number],
      breakdown: latest.lines.map((l) => ({ label: `${l.brand} ${l.name}`, qty: l.qty, amountPaise: l.ratePaise * l.qty })),
      headline: tr(lang, `आखिरी बिल ${isKaccha(latest) ? "कच्चा" : "पक्का"} #${latest.number} — ${latest.customerName || '—'} — ${F(billAmountPaise(latest, settings))}`),
    };
  }
  if (q.intent === 'bill_detail') {
    const num = q.billNumber;
    if (!num) return { ...base, headline: tr(lang, "बिल नंबर बताकर पूछें — जैसे: बिल 1042 का detail") };
    const found = data.bills.filter((b) => b.number === num);
    const bill = found.find(isPakka) ?? found[0];
    if (!bill) return { ...base, headline: tr(lang, `बिल #${num} नहीं मिला`) };
    return {
      ...base, amountPaise: billAmountPaise(bill, settings), qty: bill.lines.reduce((s, l) => s + l.qty, 0),
      billCount: 1, billNumbers: [bill.number],
      breakdown: bill.lines.map((l) => ({ label: `${l.brand} ${l.name}${l.model ? ` (${l.model})` : ''} @ ${F(l.ratePaise)}`, qty: l.qty, amountPaise: l.ratePaise * l.qty })),
      headline: tr(lang, `बिल #${bill.number} ${isKaccha(bill) ? "कच्चा" : "पक्का"} — ${bill.customerName || '—'} — कुल ${F(billAmountPaise(bill, settings))} — ${billDateISO(bill).slice(0, 10)}`),
    };
  }
  if (q.intent === 'customer_last_payment') {
    if (!customer) return { ...base, headline: q.customerName ? tr(lang, `“${q.customerName}” नाम का ग्राहक नहीं मिला`) : tr(lang, "किस ग्राहक की आखिरी पेमेंट पूछनी है? नाम बताकर पूछें।") };
    const mine = data.payments.filter((p) => p.customerId === customer.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    const last = mine[0];
    const led = computeLedger(customer, data.bills, data.payments, settings, data.returns ?? []);
    return {
      ...base, customer, paidPaise: led.totalPaidPaise, duePaise: led.duePaise, amountPaise: last?.amountPaise ?? 0,
      breakdown: mine.slice(0, 5).map((p) => ({ label: `${p.method} — ${p.date.slice(0, 10)}${p.note ? ` (${p.note})` : ''}`, qty: 0, amountPaise: p.amountPaise, dateISO: p.date })),
      headline: last ? tr(lang, `${customer.name} ने आखिरी पेमेंट ${F(last.amountPaise)} ${last.date.slice(0, 10)} को दी (${last.method}) — बाकी ${F(led.duePaise)}`) : tr(lang, `${customer.name} ने अभी कोई पेमेंट नहीं दी — बाकी ${F(led.duePaise)}`),
    };
  }
  if (q.intent === 'dead_stock' || q.intent === 'out_stock') {
    const stock = computeStock(data.items, { bills: data.bills, purchases: data.purchases ?? [], returns: data.returns ?? [], adjustments: data.stockAdjustments ?? [] });
    const sold = new Set(pakka.flatMap((b) => b.lines.map((l) => l.itemId)));
    const rows = [...stock.values()].filter((s) => (q.intent === 'out_stock' ? s.tracked && s.qty <= 0 : s.tracked && s.qty > 0 && !sold.has(s.item.id)));
    return {
      ...base, qty: rows.reduce((s, r) => s + Math.max(0, r.qty), 0),
      breakdown: rows.slice(0, 20).map((r) => ({ label: `${r.item.brand} ${r.item.name}`, qty: r.qty, amountPaise: (r.item.pricePaise ?? 0) * Math.max(0, r.qty) })),
      headline: q.intent === 'out_stock' ? tr(lang, `स्टॉक खत्म सामान: ${rows.length}`) : tr(lang, `कभी नहीं बिका लेकिन स्टॉक में पड़ा: ${rows.length} सामान`),
    };
  }
  if (q.intent === 'purchases_period') {
    const list = (data.purchases ?? []).filter((p) => inP(p.date));
    const total = list.reduce((s, p) => s + p.totalPaise, 0);
    return {
      ...base, amountPaise: total, billCount: list.length,
      breakdown: list.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 15).map((p) => ({ label: `${p.supplierName ?? tr(lang, "सप्लायर")}${p.billRef ? ` (${p.billRef})` : ''} — ${p.date.slice(0, 10)}`, qty: p.lines.reduce((s, l) => s + l.qty, 0), amountPaise: p.totalPaise, dateISO: p.date })),
      headline: tr(lang, `${label} खरीदी ${F(total)} (${list.length} खरीद)`),
    };
  }
  if (q.intent === 'expenses_period') {
    const list = (data.expenses ?? []).filter((e) => inP(e.date));
    const total = list.reduce((s, e) => s + e.amountPaise, 0);
    return {
      ...base, amountPaise: total,
      breakdown: list.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((e) => ({ label: `${e.note} — ${e.date.slice(0, 10)}`, qty: 0, amountPaise: e.amountPaise, dateISO: e.date })),
      headline: tr(lang, `${label} निकासी/खर्च ${F(total)} (${list.length} बार)`),
    };
  }
  if (q.intent === 'collectable_period') {
    // Money still to collect from customers, restricted to bills of the asked period ("इस महीने वसूलना बाकी कितना है?").
    const per = data.customers.map((c) => {
      const l = computeLedger(c, data.bills, data.payments, settings, data.returns ?? []);
      const remaining = l.allocations.filter((a) => inP(billDateISO(a.bill)) && a.remainingPaise > 0);
      return { customer: c, remainingPaise: remaining.reduce((s, a) => s + a.remainingPaise, 0), bills: remaining.map((a) => a.bill.number) };
    }).filter((r) => r.remainingPaise > 0).sort((x, y) => y.remainingPaise - x.remainingPaise);
    const total = per.reduce((s, r) => s + r.remainingPaise, 0);
    return {
      ...base, amountPaise: total, duePaise: total, billCount: per.reduce((s, r) => s + r.bills.length, 0),
      billNumbers: per.flatMap((r) => r.bills),
      breakdown: per.map((r) => ({ label: r.customer.name, qty: r.bills.length, amountPaise: r.remainingPaise })),
      headline: tr(lang, `${label} ग्राहकों से वसूलना बाकी है ${F(total)} (${per.length} ग्राहक)`)
        + (q.period === 'all' ? '' : tr(lang, ` — इस अवधि के बिलों पर`)),
    };
  }
  // returns_period
  const list = (data.returns ?? []).filter((r) => inP(r.date));
  const total = list.reduce((s, r) => s + r.amountPaise, 0);
  return {
    ...base, amountPaise: total, billCount: list.length, billNumbers: list.map((r) => r.billNumber).filter((n): n is number => typeof n === 'number'),
    breakdown: list.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 15).map((r) => ({ label: `${data.customers.find((c) => c.id === r.customerId)?.name ?? tr(lang, "ग्राहक")}${r.billNumber ? ` (बिल #${r.billNumber})` : ''} — ${r.date.slice(0, 10)}`, qty: r.lines.reduce((s, l) => s + l.qty, 0), amountPaise: r.amountPaise, dateISO: r.date })),
    headline: tr(lang, `${label} वापसी ${F(total)} (${list.length} वापसी)`),
  };
}

// --- Bizi-addendum intents -------------------------------------------------------

const AGENT_INTENTS: ChatIntent[] = ['shop_summary', 'sales_compare', 'clear_customers', 'advances', 'pending_kaccha', 'pending_pakka', 'bills_today', 'last_bill', 'bill_detail', 'customer_last_payment', 'dead_stock', 'out_stock', 'purchases_period', 'expenses_period', 'returns_period', 'collectable_period'];

function answerNewIntent(q: ChatQuery, data: ChatData, settings: Settings, now: Date, label: string, lang: Lang = 'hi', customer?: Customer): ChatAnswer {
  const base: ChatAnswer = {
    query: q, headline: '', qty: 0, amountPaise: 0, paidPaise: 0, duePaise: 0, advancePaise: 0,
    billCount: 0, breakdown: [], billNumbers: [], candidates: [], periodLabel: label,
  };
  if (q.intent === 'supplier_dues') {
    const suppliers = data.suppliers ?? [];
    const match = q.customerName ? suppliers.map((s) => ({ s, sc: nameMatchScore(q.customerName as string, s.name) })).sort((a, b) => b.sc - a.sc)[0] : undefined;
    const list = match && match.sc >= 40 ? [match.s] : suppliers;
    const ledgers = list.map((s) => computeSupplierLedger(s, data.purchases ?? [], data.supplierPayments ?? [])).filter((l) => l.duePaise > 0 || list.length === 1);
    const totalDue = ledgers.reduce((s2, l) => s2 + l.duePaise, 0);
    return {
      ...base, amountPaise: totalDue, duePaise: totalDue,
      breakdown: ledgers.sort((a, b) => b.duePaise - a.duePaise).map((l) => ({ label: l.supplier.name, qty: 0, amountPaise: l.duePaise })),
      headline: match && match.sc >= 40 ? tr(lang, `${match.s.name} को देना है ${formatINR(totalDue)}`) : tr(lang, `सप्लायरों को कुल देना है ${formatINR(totalDue)} (${ledgers.length} सप्लायर)`),
    };
  }
  if (q.intent === 'stock' || q.intent === 'low_stock') {
    const stock = computeStock(data.items, { bills: data.bills, purchases: data.purchases ?? [], returns: data.returns ?? [], adjustments: data.stockAdjustments ?? [] });
    const all = [...stock.values()];
    const filtered = all.filter((s) => {
      if (q.brand && s.item.brand.toLowerCase() !== q.brand.toLowerCase()) return false;
      if (q.category && (s.item.category ?? '').toLowerCase() !== q.category.toLowerCase()) return false;
      if (q.itemQuery) return nameMatchScore(q.itemQuery, `${s.item.brand} ${s.item.name} ${s.item.model}`) >= 40 || `${s.item.brand} ${s.item.name}`.toLowerCase().includes(q.itemQuery.toLowerCase());
      return true;
    });
    const rows = (q.intent === 'low_stock' ? filtered.filter((s) => s.low) : filtered.filter((s) => s.tracked));
    return {
      ...base, qty: rows.reduce((s, r) => s + Math.max(0, r.qty), 0),
      breakdown: rows.slice(0, 15).map((r) => ({ label: `${r.item.brand} ${r.item.name}`, qty: r.qty, amountPaise: 0 })),
      headline: q.intent === 'low_stock'
        ? tr(lang, `कम स्टॉक वाले सामान: ${rows.length} (जाँचें)`)
        : filtered.length === 1 && rows[0] ? tr(lang, `${rows[0].item.brand} ${rows[0].item.name} — स्टॉक में ${rows[0].qty} बाकी`)
        : tr(lang, `स्टॉक में कुल ${rows.reduce((s, r) => s + Math.max(0, r.qty), 0)} यूनिट (ट्रैक किए गए सामान)`),
    };
  }
  if (q.intent === 'day_book') {
    const { from } = periodRange(q.period, now, q.fromISO, q.toISO);
    const d = computeDayBook(localDayISO(now), {
      bills: data.bills, payments: data.payments, supplierPayments: data.supplierPayments ?? [],
      purchases: data.purchases ?? [], returns: data.returns ?? [], expenses: data.expenses ?? [],
    }, settings);
    void from;
    return {
      ...base, amountPaise: d.collectionsInPaise, paidPaise: d.collectionsInPaise,
      breakdown: [
        { label: tr(lang, "सुबह कैश"), qty: 0, amountPaise: d.openingCashPaise },
        { label: tr(lang, "वसूली आई"), qty: 0, amountPaise: d.collectionsInPaise },
        { label: tr(lang, "सप्लायर पेमेंट गया"), qty: 0, amountPaise: -d.supplierPaidPaise },
        { label: tr(lang, "निकासी/खर्च"), qty: 0, amountPaise: -d.expensesPaise },
        { label: tr(lang, "शाम कैश"), qty: 0, amountPaise: d.closingCashPaise },
      ],
      headline: tr(lang, `${label} कैश: खुला ${formatINR(d.openingCashPaise)} + वसूली ${formatINR(d.collectionsInPaise)} − सप्लायर ${formatINR(d.supplierPaidPaise)} − खर्च ${formatINR(d.expensesPaise)} = बंद ${formatINR(d.closingCashPaise)}`),
    };
  }
  if (q.intent === 'ageing') {
    const { from, to } = periodRange(q.period === 'today' ? 'all' : q.period, now, q.fromISO, q.toISO);
    void from; void to;
    const perCust = data.customers.map((c) => ageingForLedger(computeLedger(c, data.bills, data.payments, settings, data.returns ?? []), settings, now)).filter((a) => a.totalPaise > 0);
    const total = perCust.reduce((s, a) => s + a.totalPaise, 0);
    const over90 = perCust.reduce((s, a) => s + a.d90plusPaise, 0);
    const over60 = perCust.reduce((s, a) => s + a.d61_90Paise + a.d90plusPaise, 0);
    return {
      ...base, amountPaise: total, duePaise: total,
      breakdown: [
        { label: tr(lang, "अभी देय नहीं (not due)"), qty: 0, amountPaise: perCust.reduce((s, a) => s + a.notDuePaise, 0) },
        { label: tr(lang, "0-30 दिन पुराना"), qty: 0, amountPaise: perCust.reduce((s, a) => s + a.d0_30Paise, 0) },
        { label: tr(lang, "31-60 दिन"), qty: 0, amountPaise: perCust.reduce((s, a) => s + a.d31_60Paise, 0) },
        { label: tr(lang, "61-90 दिन"), qty: 0, amountPaise: perCust.reduce((s, a) => s + a.d61_90Paise, 0) },
        { label: tr(lang, "90+ दिन"), qty: 0, amountPaise: over90 },
      ],
      headline: tr(lang, `कुल उधारी ${formatINR(total)} — 60+ दिन पुरानी ${formatINR(over60)}, 90+ ${formatINR(over90)}`),
    };
  }
  if (AGENT_INTENTS.includes(q.intent)) return answerAgentIntent(q, data, settings, now, label, lang, customer, base);
  // gst_collected
  const { from, to } = periodRange(q.period, now, q.fromISO, q.toISO);
  const rowsAll = buildGstRegister(data.bills, data.customers, settings).filter((r) => { const t = Date.parse(r.dateISO); return t >= from.getTime() && t < to.getTime(); });
  const tot = gstTotals(rowsAll);
  return {
    ...base, amountPaise: tot.taxPaise,
    breakdown: [
      { label: tr(lang, "कर योग्य बिक्री"), qty: 0, amountPaise: tot.taxablePaise },
      { label: 'CGST', qty: 0, amountPaise: tot.cgstPaise },
      { label: 'SGST', qty: 0, amountPaise: tot.sgstPaise },
      { label: 'IGST', qty: 0, amountPaise: tot.igstPaise },
    ],
    headline: tr(lang, `${label} GST जमा हुआ ${formatINR(tot.taxPaise)} (बिक्री ${formatINR(tot.taxablePaise)})`),
  };
}
