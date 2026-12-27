import { answerQuery, type ChatAnswer, type ChatData } from './chat';
import { computeDayBook, localDayISO } from './daybook';
import { formatINR } from './money';
import type { Settings } from './types';
import type { Lang } from '../lang';

/** Tool layer for the LLM agent: deterministic computations over the COMPLETE shop data.
 *  The LLM only turns these facts into a spoken-style reply — it never does money maths itself. */
export function buildShopFacts(data: ChatData, settings: Settings, now = new Date()) {
  const rs = (paise: number) => Math.round(paise) / 100;
  const sales = (period: Parameters<typeof answerQuery>[0]['period']) => rs(answerQuery({ intent: 'sales', period }, data, settings, now).amountPaise);
  const collections = (period: Parameters<typeof answerQuery>[0]['period']) => rs(answerQuery({ intent: 'collections', period }, data, settings, now).amountPaise);
  const dues = answerQuery({ intent: 'top_dues', period: 'all' }, data, settings, now);
  const kaccha = answerQuery({ intent: 'pending_kaccha', period: 'all' }, data, settings, now);
  const pakkaPending = answerQuery({ intent: 'pending_pakka', period: 'all' }, data, settings, now);
  const low = answerQuery({ intent: 'low_stock', period: 'all' }, data, settings, now);
  const out = answerQuery({ intent: 'out_stock', period: 'all' }, data, settings, now);
  const supp = answerQuery({ intent: 'supplier_dues', period: 'all' }, data, settings, now);
  const gst = answerQuery({ intent: 'gst_collected', period: 'this_month' }, data, settings, now);
  const day = computeDayBook(localDayISO(now), {
    bills: data.bills, payments: data.payments, supplierPayments: data.supplierPayments ?? [],
    purchases: data.purchases ?? [], returns: data.returns ?? [], expenses: data.expenses ?? [],
  }, settings);
  const billsToday = answerQuery({ intent: 'bills_today', period: 'today' }, data, settings, now);
  const last = answerQuery({ intent: 'last_bill', period: 'all' }, data, settings, now);
  const advances = answerQuery({ intent: 'advances', period: 'all' }, data, settings, now);
  const ageing = answerQuery({ intent: 'ageing', period: 'all' }, data, settings, now);
  const collectableMonth = answerQuery({ intent: 'collectable_period', period: 'this_month' }, data, settings, now);
  const rows = (a: ChatAnswer, limit = 6) => a.breakdown.slice(0, limit).map((r) => ({ label: r.label, qty: r.qty, amountRs: rs(r.amountPaise) }));
  return {
    salesRs: { today: sales('today'), yesterday: sales('yesterday'), thisWeek: sales('this_week'), thisMonth: sales('this_month'), lastMonth: sales('last_month') },
    collectionsRs: { today: collections('today'), thisMonth: collections('this_month') },
    totalOutstandingRs: rs(dues.amountPaise),
    topDues: rows(dues, 5),
    collectableThisMonthRs: rs(collectableMonth.amountPaise),
    collectableThisMonthByCustomer: rows(collectableMonth, 5),
    ageingRs: rows(ageing, 5),
    advancesRs: rs(advances.amountPaise),
    pendingKacchaBills: kaccha.billNumbers,
    pendingPakkaBills: pakkaPending.billNumbers,
    billsToday: { count: billsToday.billCount, pakkaNumbers: billsToday.billNumbers },
    lastBill: last.billNumbers.length ? { number: last.billNumbers[0], headline: last.headline } : null,
    lowStock: rows(low, 10),
    outOfStock: rows(out, 10),
    supplierDuesRs: rs(supp.amountPaise),
    supplierDuesTop: rows(supp, 5),
    purchasesThisMonthRs: rs(answerQuery({ intent: 'purchases_period', period: 'this_month' }, data, settings, now).amountPaise),
    returnsThisMonthRs: rs(answerQuery({ intent: 'returns_period', period: 'this_month' }, data, settings, now).amountPaise),
    expensesTodayRs: rs(day.expensesPaise),
    expensesToday: (data.expenses ?? []).filter((e) => e.date.slice(0, 10) === localDayISO(now)).map((e) => ({ note: e.note, amountRs: rs(e.amountPaise) })),
    cashTodayRs: { opening: rs(day.openingCashPaise), collectionsIn: rs(day.collectionsInPaise), supplierPaid: rs(day.supplierPaidPaise), expenses: rs(day.expensesPaise), closing: rs(day.closingCashPaise), salesToday: rs(day.salesPaise) },
    gstThisMonthRs: { taxable: rs(gst.breakdown[0]?.amountPaise ?? 0), tax: rs(gst.amountPaise) },
  };
}

/** The specific question's deterministic answer, summarised for the LLM fact-pack. */
export function factForAnswer(a: ChatAnswer) {
  const rs = (paise: number) => Math.round(paise) / 100;
  return {
    questionIntent: a.query.intent,
    period: a.periodLabel,
    headline: a.headline,
    totalRs: rs(a.amountPaise),
    qty: a.qty,
    billCount: a.billCount,
    billNumbers: a.billNumbers,
    ...(a.customer ? { customer: a.customer.name, customerDueRs: rs(a.duePaise), customerPaidRs: rs(a.paidPaise), customerAdvanceRs: rs(a.advancePaise) } : {}),
    breakdown: a.breakdown.slice(0, 10).map((r) => ({ label: r.label, qty: r.qty, amountRs: rs(r.amountPaise) })),
  };
}

/** Offline fallback text (proxy/LLM unavailable): the deterministic answer spoken as plain sentences — never a table/card. */
export function fallbackAnswerText(a: ChatAnswer, lang: Lang): string {
  const parts = [a.headline];
  if ((a.query.intent === 'sales' || a.query.intent === 'customer_sales' || a.query.intent === 'top_items') && a.customer) {
    parts.push(lang === 'en'
      ? `Total bought ${formatINR(a.paidPaise + a.duePaise - a.advancePaise)}, paid ${formatINR(a.paidPaise)}, due ${formatINR(a.duePaise)}.`
      : `कुल खरीदा ${formatINR(a.paidPaise + a.duePaise - a.advancePaise)}, जमा ${formatINR(a.paidPaise)}, बाकी ${formatINR(a.duePaise)}।`);
  }
  for (const r of a.breakdown.slice(0, 5)) {
    if (r.amountPaise) parts.push(`${r.label}${r.qty ? ` — ${r.qty}` : ''}: ${formatINR(r.amountPaise)}`);
    else if (r.qty) parts.push(`${r.label} — ${r.qty}`);
  }
  if (a.billNumbers.length && a.breakdown.length === 0) {
    parts.push(`${lang === 'en' ? 'Bills' : 'बिल'}: ${a.billNumbers.map((n) => `#${n}`).join(', ')}`);
  }
  return parts.join('\n');
}
