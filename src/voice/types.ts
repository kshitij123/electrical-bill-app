import type { Item } from '../core/types';

export type SttMode = 'translit' | 'codemix' | 'transcribe' | 'translate' | 'verbatim';

export interface ProposedLine {
  /** Exact inventory id, or null when the model could not match confidently. */
  itemId: string | null;
  quantity: number;
  /** Per-piece price in paise SPOKEN by the shopkeeper ("230 per piece"); absent when none was spoken. Never taken from inventory. */
  ratePaise?: number;
  spokenText: string;
  confidence: number; // 0..1
  /** Candidate ids from a local search, for "did you mean?" picking. */
  candidates: string[];
}

/**
 * Deterministic rescue for a spoken per-piece price: "230 per piece",
 * "230 rupaye per pc", "at ₹145 each", "145/- per unit". A bare quantity
 * number ("2 pc") never matches — a price cue word is required.
 */
export function extractSpokenRatePaise(text: string): number | undefined {
  const patterns: RegExp[] = [
    /(\d+(?:\.\d{1,2})?)\s*(?:rupaye|rupiya|rupees?|rs\.?|₹)?\s*(?:per|\/)\s*(?:piece|pieces|pc|pcs|unit|item|nag|नग)\b/i,
    /(?:at|@)\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?)\s*(?:each|per\s*(?:piece|pc|unit))?\b/i,
    /(\d+(?:\.\d{1,2})?)\s*(?:each|\/-)\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const paise = Math.round(parseFloat(m[1]) * 100);
      if (Number.isFinite(paise) && paise > 0 && paise <= 100_000_000) return paise;
    }
  }
  return undefined;
}

/** Clean an untrusted LLM ratePaise (paise integer): sane range only, else undefined. */
function cleanRatePaise(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  if (!Number.isFinite(n)) return undefined;
  const paise = Math.round(n);
  return paise > 0 && paise <= 100_000_000 ? paise : undefined;
}

export interface VoiceParseResult {
  transcript: string;
  /** Customer named in speech (e.g. "Ramesh ke liye…"), null when none was spoken. Never invented. */
  customerName?: string | null;
  customerPhone?: string | null;
  /** कच्चा bill number stated in speech for a पक्का bill ("EB1042 ka pakka bill…"), digits only, else null. */
  referenceBillNumber?: string | null;
  lines: ProposedLine[];
  unmatched: ProposedLine[];
}

/** Clean an untrusted LLM customer name: trim/collapse whitespace, strip surrounding quotes, cap length, empty → null. */
export function cleanCustomerName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/^["'“”]+|["'“”]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return s || null;
}

/** Spoken single-digit words (English + Hinglish) → digit. "double" doubles the NEXT digit ("double eight" = 88, as in phone dictation). */
const DIGIT_WORDS: Record<string, string> = {
  zero: '0', shunya: '0', oh: '0',
  one: '1', ek: '1',
  two: '2', do: '2',
  three: '3', teen: '3',
  four: '4', chaar: '4', char: '4',
  five: '5', paanch: '5', panch: '5',
  six: '6', chhah: '6',
  seven: '7', saat: '7',
  eight: '8', aath: '8',
  nine: '9', nau: '9',
};

/** Convert a run of spoken digit-words ("nine seven one…", "…two double eight…") in `text` to a digit string; null when no run of ≥7 digits. */
export function spokenPhoneDigits(text: string): string | null {
  const tokens = text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  let best: string[] = [];
  let run: string[] = [];
  let pendingDouble = false;
  const flush = () => { if (run.length > best.length) best = run; run = []; pendingDouble = false; };
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      run.push(...tok.split(''));
      if (pendingDouble && tok.length) run.splice(run.length - tok.length, 0, tok[0]);
      pendingDouble = false;
      continue;
    }
    if (tok === 'double') { pendingDouble = true; continue; }
    const d = DIGIT_WORDS[tok];
    if (d) { run.push(d); if (pendingDouble) run.push(d); pendingDouble = false; continue; }
    flush();
  }
  flush();
  return best.length >= 7 ? best.join('') : null;
}

/** True when the whole phrase is spoken digit-words (a phone spoken digit-by-digit, misrouted as an item). */
export function isSpokenPhonePhrase(text: string): boolean {
  const tokens = text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  if (!tokens.every((t) => DIGIT_WORDS[t] !== undefined || t === 'double' || /^\d+$/.test(t))) return false;
  // Digit-word dictation needs ≥5 tokens; grouped numerals ("98123 45678") need ≥7 digits total.
  const digitCount = tokens.reduce((n, t) => n + (/^\d+$/.test(t) ? t.length : t === 'double' ? 0 : 1), 0);
  return tokens.length >= 5 || digitCount >= 7;
}

/** Replace spoken digit-words anywhere in a string with digits ("nine seven…" → "97…"); other words are dropped by the phone cleaner. */
function digitWordsToDigits(text: string): string {
  const tokens = text.toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let pendingDouble = false;
  for (const tok of tokens) {
    if (tok === '+') { out.push(tok); continue; }
    if (/^\+?\d+$/.test(tok)) { out.push(pendingDouble && tok[0] !== '+' ? tok[0] + tok : tok); pendingDouble = false; continue; }
    if (tok === 'double') { pendingDouble = true; continue; }
    const d = DIGIT_WORDS[tok];
    if (d) { out.push(pendingDouble ? d + d : d); pendingDouble = false; }
  }
  return out.join('');
}

/** Clean an untrusted LLM phone: spoken digit-words are converted first, then digits/'+' only; needs at least 7 digits, else null. */
export function cleanCustomerPhone(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const converted = digitWordsToDigits(String(v));
  const s = converted.replace(/[^\d+]/g, '').slice(0, 15);
  return (s.match(/\d/g) ?? []).length >= 7 ? s : null;
}

/**
 * Deterministic customer-name rescue from the transcript, for when the LLM
 * misroutes the name into an item line instead of `customerName`.
 * Patterns: "customer ka naam hai X", "naam hai X", "bill X ke naam par", "X ke liye …".
 */
export function extractCustomerName(transcript: string): string | null {
  const t = transcript.replace(/\s+/g, ' ').trim();
  const patterns: RegExp[] = [
    /customer(?:\s+ka)?\s+naam\s+hai[:\s]+(.+?)(?:\s+aur\b|\s+uska\b|\.|$)/i,
    /naam\s+hai[:\s]+(.+?)(?:\s+aur\b|\s+uska\b|\.|$)/i,
    /customer\s+(?:name\s+is|hai)[:\s]+(.+?)(?:\s+aur\b|\.|,|$)/i,
    /bill\s+(.+?)\s+ke\s+naam\s+(?:par|pe)\b/i,
    /^(.+?)\s+ke\s+liye\b/i,
    /([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)*)\s+ke\s+liye\b/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    const name = m ? cleanCustomerName(m[1].split(',')[0].split(/\s+(?:phone|number|mobile)\b/i)[0]) : null;
    // Reject captures that look like item phrases rather than a person (max 4 words, no item-ish words).
    if (name && name.split(' ').length <= 4 && !/\b(switch|fan|tube|light|wire|holder|anchor|philips|crompton)\b/i.test(name)) return name;
  }
  return null;
}

/** Clean an untrusted LLM कच्चा-bill reference: digits only (optional EB/# prefix stripped), 3–8 digits, else null. */
export function cleanReferenceBillNumber(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const t = String(v).replace(/\s+/g, '').replace(/^(eb|#)/i, '');
  return /^\d{3,8}$/.test(t) ? t : null;
}

/**
 * Deterministic कच्चा-number rescue from the transcript, for when the LLM omits it.
 * Patterns: "EB1042 ka pakka bill", "pakka bill 1042", "bill number 1042", "#1042".
 */
export function extractReferenceBillNumber(transcript: string): string | null {
  const t = transcript.replace(/\s+/g, ' ').trim();
  const patterns: RegExp[] = [
    /\beb\s*-?\s*(\d{3,8})\b/i,
    /#\s*(\d{3,8})\b/,
    /(?:bill|कच्चा|पक्का|kaccha|pakka)\s*(?:number|no\.?|#)?\s*[:]?\s*(\d{3,8})\b/i,
    /(\d{3,8})\s*(?:ka|ke|ke liye)?\s*(?:pakka|kaccha|पक्का|कच्चा)\b/i,
    /(\d{3,8})\s+number\b/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    const n = m ? cleanReferenceBillNumber(m[1]) : null;
    if (n) return n;
  }
  return null;
}

/** True when an unmatched line is just the कच्चा-reference phrase ("EB1042 ka pakka bill") echoed as an item. */
export function isReferenceBillLine(line: ProposedLine, referenceBillNumber: string | null): boolean {
  if (line.itemId || !referenceBillNumber) return false;
  const s = line.spokenText;
  return s.includes(referenceBillNumber) && /\b(eb|bill|pakka|kaccha|number)\b/i.test(s);
}

const normTokens = (text: string): string[] =>
  text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);

/**
 * Token sets of the transcript sentences that talk about the customer
 * ("customer ka naam hai … phone number hai …"). The LLM sometimes echoes such
 * a whole sentence back as an unmatched item line even after filling
 * customerName/customerPhone correctly — those lines must be dropped, or the
 * confirmation panel shows them as yellow "not matched" rows.
 */
export function customerClauseTokenSets(transcript: string): Set<string>[] {
  return transcript
    .split(/[.!?;]+/)
    .filter((s) => /\b(customer|naam|phone|mobile|ke\s+liye|ke\s+naam)\b/i.test(s))
    .map((s) => new Set(normTokens(s)));
}

export function isCustomerClauseLine(
  line: ProposedLine,
  customerName: string | null,
  clauseSets: Set<string>[],
): boolean {
  if (line.itemId) return false;
  const tokens = normTokens(line.spokenText);
  if (tokens.length === 0) return false;
  // Whole/part of a customer sentence: ≥60% of the line's words come from a customer clause.
  const inClause = clauseSets.some((set) => {
    const hit = tokens.filter((t) => set.has(t)).length;
    return hit / tokens.length >= 0.6;
  });
  if (inClause) return true;
  // Fallback when the transcript has no sentence breaks: line contains the extracted
  // customer name together with a customer cue word.
  if (customerName) {
    const text = tokens.join(' ');
    const name = normTokens(customerName).join(' ');
    if (name && text.includes(name) && /\b(customer|naam|phone|mobile|number|ke)\b/.test(text)) return true;
  }
  return false;
}

const clampQty = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseInt(String(v), 10);
  // 0 is preserved: on a पक्का bill "fan zero mila" means the line was not found (removed on confirm).
  if (!Number.isFinite(n) || n < 0) return 1;
  return Math.min(999, Math.floor(n));
};
const clamp01 = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
};

/**
 * Validate untrusted LLM output: unknown ids are dropped to null (never invented),
 * quantities/confidence clamped, and unmatched entries merge into lines with
 * itemId=null so the confirmation panel can offer local-search candidates.
 */
export function validateVoiceParse(transcript: string, raw: unknown, items: Item[]): VoiceParseResult {
  const byId = new Map(items.filter((i) => i.active).map((i) => [i.id, i]));
  const out: ProposedLine[] = [];
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const read = (v: unknown, forceUnmatched: boolean): ProposedLine | null => {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    const spokenText = String(o.spokenText || '').trim();
    if (!spokenText) return null;
    const id = typeof o.itemId === 'string' && byId.has(o.itemId) && !forceUnmatched ? o.itemId : null;
    // Spoken price: LLM's ratePaise first, else rescue from the line's own words.
    const ratePaise = cleanRatePaise(o.ratePaise) ?? extractSpokenRatePaise(spokenText);
    return {
      itemId: id,
      quantity: clampQty(o.quantity),
      ...(ratePaise !== undefined ? { ratePaise } : {}),
      spokenText,
      confidence: id ? clamp01(o.confidence) : Math.min(0.5, clamp01(o.confidence)),
      candidates: [],
    };
  };
  for (const l of Array.isArray(src.lines) ? src.lines : []) {
    const p = read(l, false);
    if (p) out.push(p);
  }
  for (const l of Array.isArray(src.unmatched) ? src.unmatched : []) {
    const p = read(l, true);
    if (p) out.push(p);
  }
  // --- Customer rescue -------------------------------------------------------
  // The LLM sometimes misroutes the customer clause into item lines (a person's
  // name as "not matched", the spoken phone digits as an unmatched phrase) and
  // leaves customerName/customerPhone null. Recover deterministically from the
  // transcript + those spurious lines, and drop the spurious lines.
  let customerName = cleanCustomerName(src.customerName) ?? extractCustomerName(transcript);
  let customerPhone = cleanCustomerPhone(src.customerPhone) ?? spokenPhoneDigits(transcript);
  const referenceBillNumber = cleanReferenceBillNumber(src.referenceBillNumber) ?? extractReferenceBillNumber(transcript);
  const clauseSets = customerClauseTokenSets(transcript);
  const kept: ProposedLine[] = [];
  for (const l of out) {
    if (isReferenceBillLine(l, referenceBillNumber)) continue; // "EB1042 ka pakka bill" echo — captured as the reference, not an item
    if (isSpokenPhonePhrase(l.spokenText)) {
      customerPhone ??= spokenPhoneDigits(l.spokenText);
      continue;
    }
    if (isCustomerClauseLine(l, customerName, clauseSets)) {
      customerPhone ??= spokenPhoneDigits(l.spokenText);
      continue; // whole customer sentence echoed as an item — fields already captured above
    }
    const spokenClean = cleanCustomerName(l.spokenText);
    if (!l.itemId && spokenClean && customerName
      && (spokenClean.toLowerCase() === customerName.toLowerCase() || customerName.toLowerCase().includes(spokenClean.toLowerCase()))) {
      continue; // the customer-name line the model invented — already captured above
    }
    kept.push(l);
  }
  // Guard against double-segmentation ("tube" carved out of "holder for tube"):
  // a line whose spoken words are a strict subset of another line's is a fragment — drop it.
  const toks = kept.map((l) => new Set(l.spokenText.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean)));
  const lines = kept.filter((_, i) => !toks.some((other, j) => j !== i && other.size > toks[i].size && [...toks[i]].every((t) => other.has(t))));
  // Single-item utterance: the price words may sit outside the line's spokenText — rescue from the whole transcript.
  if (lines.length === 1 && lines[0].ratePaise === undefined) {
    const rescued = extractSpokenRatePaise(transcript);
    if (rescued !== undefined) lines[0] = { ...lines[0], ratePaise: rescued };
  }
  // Seller is never taken from speech (always राजस्थान इलेक्ट्रिकल्स by default) — only customer fields pass through.
  return {
    transcript,
    customerName,
    customerPhone,
    referenceBillNumber,
    lines,
    unmatched: [],
  };
}
