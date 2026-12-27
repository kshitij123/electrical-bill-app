import { nameMatchScore, suggestCustomers } from './customers';
import { cleanCustomerName, extractCustomerName } from '../voice/types';
import type { ChatQuery, ChatPeriod, ChatIntent } from './chat';
import type { Customer, Item, PaymentMethod } from './types';

export interface ProposedPayment {
  customerId?: string;
  customerName?: string | null;
  amountPaise: number;
  method: PaymentMethod;
  date?: string;
  note?: string;
}

export interface ChatParseResult {
  transcript: string;
  query?: ChatQuery;
  payment?: ProposedPayment;
  candidates: Customer[];
  /** True when a real cue (intent/period/customer/brand/item/bill no.) was understood — false = best-guess fallback. */
  recognized?: boolean;
}

/** Conversation context from the previous agent turn, for follow-ups like “uska baki?” / “aur is mahine?”. */
export interface ChatContext {
  customerId?: string; brand?: string; category?: string; itemQuery?: string; period?: ChatPeriod;
}

const INTENTS: ChatIntent[] = ['sales', 'customer_balance', 'customer_sales', 'top_items', 'collections', 'top_dues', 'supplier_dues', 'stock', 'low_stock', 'day_book', 'ageing', 'gst_collected', 'shop_summary', 'sales_compare', 'clear_customers', 'advances', 'pending_kaccha', 'pending_pakka', 'bills_today', 'last_bill', 'bill_detail', 'customer_last_payment', 'dead_stock', 'out_stock', 'purchases_period', 'expenses_period', 'returns_period', 'collectable_period'];
const PERIODS: ChatPeriod[] = ['today', 'yesterday', 'this_week', 'this_month', 'last_month', 'all', 'custom'];
const METHODS: PaymentMethod[] = ['cash', 'upi', 'bank', 'cheque'];

/** Validate untrusted LLM output: unknown customer ids dropped, periods/intents clamped, amounts clamped. */
export function validateChatParse(transcript: string, raw: unknown, customers: Customer[]): ChatParseResult {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: ChatParseResult = { transcript, candidates: [] };

  const payRaw = src.payment && typeof src.payment === 'object' ? (src.payment as Record<string, unknown>) : null;
  const amountPaise = payRaw ? Math.round(Number(payRaw.amountPaise)) : NaN;
  if (payRaw && Number.isFinite(amountPaise) && amountPaise > 0 && amountPaise <= 1_000_000_000) {
    const custId = typeof payRaw.customerId === 'string' && customers.some((c) => c.id === payRaw.customerId) ? payRaw.customerId : undefined;
    const custName = cleanCustomerName(payRaw.customerName) ?? extractCustomerName(transcript);
    out.payment = {
      customerId: custId,
      customerName: custName,
      amountPaise,
      method: METHODS.includes(payRaw.method as PaymentMethod) ? (payRaw.method as PaymentMethod) : 'cash',
      date: typeof payRaw.date === 'string' && !Number.isNaN(Date.parse(payRaw.date)) ? payRaw.date : new Date().toISOString(),
      note: typeof payRaw.note === 'string' && payRaw.note.trim() ? payRaw.note.trim().slice(0, 120) : undefined,
    };
    if (!custId && custName) out.candidates = suggestCustomers(customers, custName);
    return out;
  }

  const qRaw = src.query && typeof src.query === 'object' ? (src.query as Record<string, unknown>) : src;
  const intent = INTENTS.includes(qRaw.intent as ChatIntent) ? (qRaw.intent as ChatIntent) : 'sales';
  const period = PERIODS.includes(qRaw.period as ChatPeriod) ? (qRaw.period as ChatPeriod) : 'today';
  const custId = typeof qRaw.customerId === 'string' && customers.some((c) => c.id === qRaw.customerId) ? qRaw.customerId : undefined;
  const custName = custId ? undefined : (cleanCustomerName(qRaw.customerName) ?? undefined);
  out.query = {
    intent, period, customerId: custId, customerName: custName,
    brand: typeof qRaw.brand === 'string' && qRaw.brand.trim() ? qRaw.brand.trim().slice(0, 40) : undefined,
    category: typeof qRaw.category === 'string' && qRaw.category.trim() ? qRaw.category.trim().slice(0, 40) : undefined,
    itemQuery: typeof qRaw.itemQuery === 'string' && qRaw.itemQuery.trim() ? qRaw.itemQuery.trim().slice(0, 60) : undefined,
    fromISO: typeof qRaw.fromISO === 'string' && !Number.isNaN(Date.parse(qRaw.fromISO)) ? qRaw.fromISO : undefined,
    toISO: typeof qRaw.toISO === 'string' && !Number.isNaN(Date.parse(qRaw.toISO)) ? qRaw.toISO : undefined,
    billNumber: typeof qRaw.billNumber === 'number' && qRaw.billNumber > 0 ? Math.round(qRaw.billNumber) : undefined,
  };
  out.recognized = true;
  if (custName) out.candidates = suggestCustomers(customers, custName);
  return out;
}

const NUM_WORDS: Record<string, number> = {
  ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, chaar: 4, char: 4, four: 4,
  paanch: 5, panch: 5, five: 5, chhah: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8,
  nau: 9, nine: 9, dus: 10, ten: 10, bees: 20, pachas: 50,
};

/** Parse a spoken/typed amount: ₹5,000 / 5000 / paanch hazaar / do hazaar paanch sau. Returns paise or null. */
export function parseAmountPaise(text: string): number | null {
  const t = text.replace(/,/g, '');
  const digits = t.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(hazaar|hazaa?r|k|thousand|lakh)?/i);
  // Word-amounts first when no plain large digit run exists.
  const lower = t.toLowerCase();
  const wordAmount = (): number | null => {
    const toks = lower.replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(Boolean);
    let total = 0; let current = 0; let seen = false;
    for (const tok of toks) {
      if (NUM_WORDS[tok] !== undefined) { current += NUM_WORDS[tok]; seen = true; }
      else if (tok === 'sau' || tok === 'hundred') { current = Math.max(1, current) * 100; seen = true; }
      else if (tok === 'hazaar' || tok === 'hazar' || tok === 'thousand') { total += Math.max(1, current) * 1000; current = 0; seen = true; }
      else if (tok === 'lakh' || tok === 'lac') { total += Math.max(1, current) * 100000; current = 0; seen = true; }
    }
    const v = total + current;
    return seen && v > 0 ? v : null;
  };
  if (digits) {
    let v = parseFloat(digits[1]);
    const unit = (digits[2] || '').toLowerCase();
    if (unit === 'hazaar' || unit === 'hazar' || unit === 'k' || unit === 'thousand') v *= 1000;
    if (unit === 'lakh') v *= 100000;
    if (Number.isFinite(v) && v > 0) return Math.round(v * 100);
  }
  const w = wordAmount();
  return w !== null ? w * 100 : null;
}

const PAYMENT_CUES = /\b(diye|diya|payment|peament|jama|vasooli|wasooli|wasool|paise diye|de diye|ne diye|ne de diye|amount diya|bheja|cash diye|upi kiya|bank me|cheque diya)\b/i;

/** Extract a bill number: "EB1042", "bill 1042", "#1042", "बिल 1042". */
export function extractBillNumber(t: string): number | undefined {
  const m = t.replace(/\s+/g, ' ').match(/(?:bill|बिल|EB|#)\s*#?\s*(\d{1,7})/i);
  return m ? parseInt(m[1], 10) : undefined;
}

const DEVA_MAP: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh',
  'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l',
  'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'क्ष': 'ksh', 'त्र': 'tr', 'ज्ञ': 'gy',
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ं': 'n', 'ँ': 'n', 'ः': 'h', '़': '', '्': '', 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
};
/** Rough Devanagari→Roman transliteration so Hindi-spelled names (“लक्ष्मिनगढ़ वाला”) match roman master names (“Lakshmangarh wala”). */
export function devanagariToRoman(s: string): string {
  const chars = [...s];
  const consonant = (c: string) => 'कखगघङचछजझटठडढणतथदधनपफबभमयरलवशषसह'.includes(c);
  const vowelSign = (c: string) => 'ािीुूृेैोौ'.includes(c);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === ' ') { out += ' '; continue; }
    const mapped = DEVA_MAP[ch];
    if (mapped !== undefined) {
      out += mapped;
      // inherent 'a': a consonant NOT followed by halant / vowel-sign / word-end carries one (लक्ष्मिनगढ़ → lakshmingadh)
      if (consonant(ch)) {
        const next = chars[i + 1];
        if (next && next !== ' ' && next !== '्' && next !== '़' && !vowelSign(next) && !'.,?'.includes(next)) out += 'a';
      }
      continue;
    }
    if (/[a-zA-Z0-9]/.test(ch)) out += ch;
    else if (!/[\u0900-\u097F]/.test(ch)) out += ch;
    // unknown Devanagari signs are dropped
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Offline Hinglish parser: period + brand/category/customer + payment intent. No network needed. */
export function parseChatTextOffline(transcript: string, customers: Customer[], items: Item[], context?: ChatContext): ChatParseResult {
  const t = transcript.trim();
  const lower = t.toLowerCase();

  // Payment intent: "<name> ne ... diye/jama" with an amount.
  const amountPaise = parseAmountPaise(t);
  // Only a patterned name ("X ne ... diye", "X ke liye", "naam hai X") counts as a customer —
  // never the whole question sentence, or every bill would be filtered out.
  const extractedName = extractCustomerName(t) ?? (() => {
    const m = t.replace(/\s+/g, ' ').match(/^(.+?)\s+ne\s+.*(?:diye|diya|jama|bheja)/i);
    return m ? cleanCustomerName(m[1]) : null;
  })();
  const customerName = extractedName;
  if (PAYMENT_CUES.test(lower) && amountPaise !== null && amountPaise > 0) {
    const method: PaymentMethod = /\bupi\b/i.test(t) ? 'upi' : /\bbank\b/i.test(t) ? 'bank' : /\bcheque\b|\bcheck\b/i.test(t) ? 'cheque' : 'cash';
    const found = customerName ? suggestCustomers(customers, customerName) : [];
    return {
      transcript: t,
      payment: { customerId: found[0]?.id, customerName: customerName ?? undefined, amountPaise, method, date: new Date().toISOString() },
      candidates: found.length > 1 ? found : [],
    };
  }

  const explicitPeriod = /(pichhle|पिछले|last)\s*(महीने|महिने|mahine|month)|last month/i.test(t) ? 'last_month'
    : /(is|इस)\s*(महीने|महिने|mahine|month)|this month/i.test(t) ? 'this_month'
    : /(is|this)\s*(हफ़्ते|हफ्ते|hafte|hafta|week|saptah)/i.test(t) ? 'this_week'
    : /\b(kal|yesterday|yestday|yesterdy)\b|कल/i.test(t) && !/\bkal\b.*(baki|baaki|due)/i.test(t) ? 'yesterday'
    : /\b(aaj|today)\b|आज/i.test(t) ? 'today'
    : /\b(sab|saara|all time|kabhi bhi|total overall)\b/i.test(t) ? 'all'
    : undefined;
  const period: ChatPeriod = explicitPeriod ?? context?.period ?? 'today';

  const billNumber = extractBillNumber(t);
  const isFollowUp = /\b(us ka|uska|uski|is ka|iska|iski|wahi|aur|usne|unka|inko|inhe)\b/i.test(t) || /उसका|इसका|और/.test(t);
  const has = (re: RegExp) => re.test(t);

  const intent: ChatIntent =
    billNumber !== undefined && has(/(detail|batao|dikhao|kaun|किस|बताओ|details|what|kis naam|कुल)/i) ? 'bill_detail'
    : has(/(summary|samaansh|saransh|सारांश|overview|poora hisaab|pura hisab|aaj ka haal|shop summary)/i) ? 'shop_summary'
    : has(/(pichhle mahine se|last month.*(compare|vs|mukabla|तुलना)|compare|मुकाबला|तुलना)/i) ? 'sales_compare'
    : has(/(supplier|सप्लायर|खरीद)/i) && has(/(dena|payable|kitna|कितना|उधार|baki|baaki)/i) && !has(/^(is|इस)/i) ? 'supplier_dues'
    : has(/(kharid|खरीद|purchase)/i) && has(/(kitn|कितन|कुल|total|aaj|is mahine|this month|महीने)/i) ? 'purchases_period'
    : has(/(nikasi|निकासी|खर्च|expense|kharcha)/i) ? 'expenses_period'
    : has(/(vapsi|वापसी|return|credit note)/i) ? 'returns_period'
    : has(/(stock|स्टॉक)/i) && has(/(khatam|shunya|zero|out of stock|खत्म)/i) ? 'out_stock'
    : has(/(stock|स्टॉक)/i) && has(/(kam|कम|low|khatam|खत्म)/i) ? 'low_stock'
    : has(/(kabhi nahi bika|nahi bika|dead stock|बिका नहीं|sold never|never sold)/i) ? 'dead_stock'
    : has(/(stock|स्टॉक|bacha|बचा|inventory)/i) ? 'stock'
    : has(/(day ?book|rozmel|रोज़मेल|aaj cash|आज कैश|cash kitna|cash in hand|गल्ला)/i) ? 'day_book'
    : has(/(purani udhari|पुरानी उधार|ageing|60 din|90 din|60\+|90\+)/i) ? 'ageing'
    : has(/\bgst\b/i) ? 'gst_collected'
    : has(/(khata saaf|खाता साफ|clear khata|no dues|koi baki nahi|koi baaki nahi)/i) ? 'clear_customers'
    : has(/(advance|एडवांस)/i) ? 'advances'
    : has(/(servant|सर्वेंट|godam|गोदाम)/i) && has(/(pakka.*baki|pakka.*ban|पक्का.*बाकी|पक्का.*बन|laut aaya|लौट आया|returned)/i) ? 'pending_pakka'
    : has(/(kaccha|कच्च)/i) || (has(/(servant|सर्वेंट|godam|गोदाम)/i) && has(/(pending|baki|bacha|atka|लौट)/i)) ? 'pending_kaccha'
    : has(/(kitne bill|बिल बने|bills made|bill.*aaj)/i) && has(/(aaj|today|बने)/i) ? 'bills_today'
    : has(/(aakhri bill|last bill|latest bill|सबसे आखिरी बिल|नया bill|newest bill)/i) ? 'last_bill'
    : has(/(last payment|aakhri payment|पिछली पेमेंट|आखिरी पेमेंट|आखिरी जमा|akhiri jama|last jama)/i) ? 'customer_last_payment'
    : has(/(sabse zyada|udhari|udhaar|उधार|outstanding|biggest due|sabse bada baki|owes|कुल बाकी)/i) && has(/(kis|kaun|kiske|kiske paas|sabse zyada|उधारी|outstanding|कुल बाकी|owes)/i) ? 'top_dues'
    : has(/(need to collect|to collect|collect from|collect karna|वसूलना|वसूलने|लेना है.*बाकी|amount.*collect)/i) ? 'collectable_period'
    : has(/(kaun.*(paisa|payment) diya|kisne.*(jama|payment|दिया)|किसने.*(पेमेंट|जमा|दिया)|who paid)/i) ? 'collections'
    : has(/(baki|baaki|बाकी|balance|due|dena है|kitna dena|outstanding hai|उधारी कितनी)/i) ? 'customer_balance'
    : has(/(sabse zyada|zyada bika|top|सबसे|best.?sell)/i) && has(/(bika|बिक|bikne|becha|saman|item|सामान)/i) ? 'top_items'
    : has(/(vasooli|wasooli|wasool|jama hua|वसूली|collected|collect)/i) ? 'collections'
    : (customerName || context?.customerId) && has(/(ko|ke liye|ne kitna|bought|खरीदा)/i) ? 'customer_sales'
    : isFollowUp && context?.customerId && has(/(baki|baaki|balance|due)/i) ? 'customer_balance'
    : 'sales';

  const brands = Array.from(new Set(items.filter((i) => i.active).map((i) => i.brand)));
  const brand = brands.find((b) => lower.includes(b.toLowerCase())) ?? context?.brand;
  const categories = Array.from(new Set(items.filter((i) => i.active).map((i) => i.category)));
  const category = categories.find((c) => lower.includes(c.toLowerCase())) ?? context?.category;
  // Item: longest active item name/model/alias appearing in the question.
  const itemHit = items.filter((i) => i.active).map((i) => ({ i, keys: [i.name, i.model, ...i.aliases].filter((k) => k && k.length > 2) }))
    .filter((r) => r.keys.some((k) => lower.includes(k.toLowerCase())))
    .sort((a, b) => Math.max(...b.keys.map((k) => k.length)) - Math.max(...a.keys.map((k) => k.length)))[0];
  const itemQuery = itemHit ? `${itemHit.i.brand} ${itemHit.i.name}` : context?.itemQuery;

  // Customer: prefer a known customer whose name appears (fuzzily) in the text.
  let bestCust: Customer | undefined;
  if (customerName) {
    const s = suggestCustomers(customers, customerName);
    if (s.length === 1) bestCust = s[0];
  }
  // Also scan customer names directly (handles "Lakshman Garhwala ko...").
  if (!bestCust) {
    for (const c of customers) {
      const toks = c.name.toLowerCase().split(/\s+/).filter((x) => x.length > 2);
      if (toks.length && toks.every((tok) => lower.includes(tok))) { bestCust = c; break; }
    }
  }
  // Hindi-spelled name ("लक्ष्मिनगढ़ वाला") vs roman master name ("Lakshmangarh wala"): transliterate + fuzzy per token.
  if (!bestCust) {
    const canon = (s: string) => s.replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/ph/g, 'f').replace(/sh/g, 's').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/ch/g, 'c').replace(/z/g, 'j').replace(/v/g, 'w');
    const lev = (a: string, b: string): number => {
      const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
      for (let j = 1; j <= b.length; j++) m[0][j] = j;
      for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      return m[a.length][b.length];
    };
    const romanToks = t.split(/\s+/).filter((w) => /[\u0900-\u097F]/.test(w)).flatMap((w) => devanagariToRoman(w).toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean);
    for (const c of customers) {
      const toks = c.name.toLowerCase().split(/\s+/).filter((x) => x.length > 2);
      const skel = (s: string) => canon(s).replace(/[aeiou]/g, '');
      if (toks.length && toks.every((tok) => romanToks.some((rt) => nameMatchScore(rt, tok) >= 60 || rt === tok || lev(canon(rt), canon(tok)) <= Math.max(2, Math.floor(tok.length / 4)) || (tok.length >= 8 && rt.length >= 8 && lev(skel(rt), skel(tok)) <= 2)))) { bestCust = c; break; }
    }
  }
  if (!bestCust && isFollowUp && context?.customerId) bestCust = customers.find((c) => c.id === context.customerId);

  // "sold to <customer>" / "X ko kitna becha" with a resolved customer is a customer-sales question.
  const finalIntent: ChatIntent = intent === 'sales' && bestCust && has(/(sold|sell|becha|बेचा|बिका|दिया)/i) ? 'customer_sales' : intent;
  const query: ChatQuery = {
    intent: finalIntent, period,
    customerId: bestCust?.id,
    customerName: bestCust ? undefined : (customerName ?? undefined),
    brand, category, itemQuery, billNumber,
  };
  const salesCue = has(/(bikri|बिक्री|sold|sales|becha|बेचा)/i);
  const recognized = intent !== 'sales' || salesCue || !!bestCust || (!!brand && salesCue) || (!!category && salesCue) || (!!itemQuery && has(/(stock|स्टॉक|kitna|कितना)/i)) || billNumber !== undefined;
  return { transcript: t, query, recognized, candidates: bestCust || recognized ? (bestCust ? [] : (customerName ? suggestCustomers(customers, customerName) : [])) : [] };
}
