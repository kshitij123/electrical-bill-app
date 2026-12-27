// Thin local proxy: holds SARVAM_API_KEY server-side (never in the browser bundle).
// Run: node server/proxy.mjs   (listens on PORT or 8787)
//   POST /api/voice/transcribe  multipart audio -> Sarvam saaras:v4 speech-to-text
//   POST /api/voice/parse       {transcript, items, model} -> LLM tool-calling loop
//   GET  /api/health            {ok, configured}
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Minimal .env.local loader (no deps).
if (existsSync(join(root, '.env.local'))) {
  for (const line of readFileSync(join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}
const KEY = process.env.SARVAM_API_KEY || '';
const MODEL = process.env.SARVAM_REASONING_MODEL || 'sarvam-105b-conversations';
const STT_URL = 'https://api.sarvam.ai/speech-to-text';
const CHAT_URL = 'https://api.sarvam.ai/v2/chat/completions';
const MAX_AUDIO = 6 * 1024 * 1024;
const MAX_JSON = 2 * 1024 * 1024;

const DIST_DIR = join(root, 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8' };
export function contentTypeFor(p) { return MIME[extname(p).toLowerCase()] || 'application/octet-stream'; }

/** Resolve a request path inside dist/ for production static hosting; null = 404.
 *  SPA fallback: extension-less paths serve index.html; traversal outside dist is rejected. */
export function resolveStaticPath(urlPath, distDir = DIST_DIR) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath || '/'); } catch { return null; }
  const rel = normalize(decoded).replace(/^(?:\.\.[\\/])+/, '').replace(/^\/+/, '');
  const joined = join(distDir, rel);
  if (!joined.startsWith(distDir)) return null;
  try {
    if (existsSync(joined) && statSync(joined).isFile()) return joined;
  } catch { /* fall through */ }
  if (extname(rel)) return null; // missing asset → real 404, not the SPA shell
  const index = join(distDir, 'index.html');
  return existsSync(index) ? index : null;
}

function serveStatic(req, res, urlPath) {
  const file = resolveStaticPath(urlPath);
  if (!file) return send(res, 404, { error: 'not found' });
  const isIndex = file.endsWith('index.html');
  res.writeHead(200, {
    'content-type': contentTypeFor(file),
    'content-length': statSync(file).size,
    ...(isIndex ? { 'cache-control': 'no-cache' } : { 'cache-control': 'public, max-age=31536000, immutable' }),
  });
  if (req.method === 'HEAD') return res.end();
  return res.end(readFileSync(file));
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('payload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function sarvamFetch(url, init) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45_000);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, headers: { 'api-subscription-key': KEY, ...(init.headers || {}) } });
  } finally { clearTimeout(t); }
}

// --- inventory search for the search_inventory tool (mirrors src/core/search.ts scoring, server copy) ---
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// ASR-spelling-tolerant token match (mirrors src/core/search.ts): "baton" must find "batten".
function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const cur = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  }
  return row[b.length];
}
function tokenMatches(qToken, fieldToken) {
  if (fieldToken.includes(qToken) || qToken.includes(fieldToken)) return true;
  const max = qToken.length <= 3 ? 0 : qToken.length === 4 ? 1 : 2;
  if (!max || Math.abs(qToken.length - fieldToken.length) > max) return false;
  return editDistance(qToken, fieldToken) <= max;
}
const everyTokenMatches = (qTokens, normalizedField) => qTokens.every((t) => normalizedField.split(' ').filter(Boolean).some((ft) => tokenMatches(t, ft)));
function score(item, query) {
  const q = norm(query); if (!q) return 1;
  const fields = [[item.name, 5], [item.brand, 4], [item.model, 4], [item.category, 3], ...(item.aliases || []).map((a) => [a, 6])];
  let best = 0;
  for (const [raw, w] of fields) {
    const f = norm(raw); if (!f) continue;
    if (f === q) best = Math.max(best, w * 4);
    else if (f.includes(q)) best = Math.max(best, w * 3);
    else if (everyTokenMatches(q.split(' '), f)) best = Math.max(best, w * 2);
  }
  const joined = norm([item.name, item.category, ...(item.aliases || [])].join(' ')).replace(/ /g, '');
  if (joined.includes(q.replace(/ /g, ''))) best = Math.max(best, 10);
  const all = norm(fields.map(([f]) => f).join(' '));
  const qTokens = q.split(' ');
  if (qTokens.every((t) => all.includes(t))) best = Math.max(best, 12);
  else if (everyTokenMatches(qTokens, all)) best = Math.max(best, 8); // ASR misspellings, e.g. "baton" for "batten"
  return best;
}
export function searchInventory(items, query, limit = 5) {
  return (Array.isArray(items) ? items : [])
    .filter((i) => i && i.active !== false && i.id)
    .map((item) => ({ item, s: score(item, query) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(({ item }) => ({ id: item.id, name: item.name, brand: item.brand, model: item.model || '', category: item.category || '' }));
}

const TOOLS = [{
  type: 'function',
  function: {
    name: 'search_inventory',
    description: 'Search the shop inventory for items matching a spoken item description (name, brand, model, category or alias, Hinglish/ASR spellings allowed). Returns ranked candidate items.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Item description to search, e.g. "anchor switch 16a" or "tube light"' } }, required: ['query'] },
  },
}];
const SYSTEM = [
  'You help an electrical shopkeeper build a bill from a spoken Hinglish utterance.',
  'Use the search_inventory tool to find the exact inventory item for each spoken item.',
  'The shopkeeper may mispronounce words and speech-to-text may mishear them (e.g. "baton" for "batten", "tubelight" split or merged). You are a matching agent: reason phonetically over brand, item name, model and aliases when the spoken words are imperfect — do not require exact spelling.',
  'A compact inventory catalog is provided in the user message. Prefer tool results, but if the tool returns nothing useful, you may match directly against catalog entries whose name/brand/model/aliases are phonetically close to what was spoken, with confidence below 0.7.',
  'Segment the utterance into items by noun phrases. Each spoken word belongs to exactly ONE item: never reuse a word in two lines, and never split one noun phrase into two items. E.g. "Anchor baton holder for tube two pieces" is ONE item (the batten holder for tube) — "tube" inside that phrase is NOT a separate tubelight.',
  'A quantity spoken once applies to its item only. Never copy the same quantity onto a second line unless separate quantities were spoken for separate items.',
  'Spoken quantities may be Hindi/Hinglish words (ek=1, do=2, teen=3, chaar=4, paanch=5, chhah=6, saat=7, aath=8, nau=9, dus=10, aadha dozen=6) or English number words (one, two, pieces/pcs); default quantity is 1.',
  'Only use item ids from tool results or the catalog. Never invent ids.',
  'PRICE COMES FROM SPEECH ONLY: inventory has no prices. When the shopkeeper speaks a per-piece price for an item ("230 per piece", "230 rupaye wala", "at 230 each", "145 per pc"), put ratePaise on that line as integer PAISE (230 rupees = 23000). The price words belong to that item\'s line. When no price is spoken for an item, omit ratePaise (or null) — never guess a price.',
  'Also extract the CUSTOMER (buyer) when the utterance names a person: "Ramesh ke liye do switch", "customer Suresh hai", "bill Suresh ke naam par banao", "customer ka naam hai Lakshman Garhwala" -> customerName "Ramesh"/"Suresh"/"Lakshman Garhwala". The customer clause is NOT an item: never create a line (not even unmatched) for the person\'s name, and never reuse those words in any line\'s spokenText.',
  'Phone numbers are spoken digit by digit, in English or Hinglish number words ("nine seven one seven one two double eight six eight"). Convert them to a plain digit string in customerPhone ("9717128868"; "double eight" = "88"). The spoken phone digits are NOT an item either: never create a line for them. Include customerPhone only when digits are actually spoken; otherwise null.',
  'Never invent a customer name or phone; use null when no person/number is present. Never treat the shop/seller name as the customer, and never return a sellerName field — the seller is fixed shop-side.',
  'The shopkeeper may be making the final (पक्का) bill against an earlier कच्चा bill: "EB1042 ka pakka bill banao, pankha do mila" -> referenceBillNumber "1042", and each quantity is the quantity actually FOUND (0 when nothing was found). The reference phrase is NOT an item: never create a line for the bill number / pakka-kaccha words. Include referenceBillNumber (digits only) only when a bill number is actually spoken; otherwise null.',
  'After searching, reply with ONLY a JSON object: {"customerName":"..."|null,"customerPhone":"..."|null,"referenceBillNumber":"..."|null,"lines":[{"itemId":"...","quantity":2,"ratePaise":23000,"spokenText":"...","confidence":0.9}],"unmatched":[{"spokenText":"...","quantity":1,"ratePaise":23000}]}',
  'If a match is ambiguous, put the best candidate in lines with confidence below 0.6, or list it in unmatched.',
].join('\n');

/** Compact one-line-per-item catalog so the model can phonetically match imperfect speech itself. */
function catalogOf(items) {
  return (Array.isArray(items) ? items : [])
    .filter((i) => i && i.active !== false && i.id)
    .slice(0, 400)
    .map((i) => `${i.id} | ${[i.brand, i.name, i.model, i.category].filter(Boolean).join(' ')}${i.aliases?.length ? ` | aliases: ${i.aliases.join(', ')}` : ''}`)
    .join('\n');
}

/**
 * Deterministic guard against double-segmentation: if one line's spoken words are a
 * strict subset of another line's (e.g. "tube" carved out of "anchor baton holder for tube"),
 * the smaller line is a fragment of the same spoken item — drop it.
 */
export function dropSubsetLines(lines) {
  if (!Array.isArray(lines)) return lines;
  const toks = lines.map((l) => new Set(norm(l?.spokenText).split(' ').filter(Boolean)));
  return lines.filter((l, i) => !toks.some((other, j) => j !== i && other.size > toks[i].size && [...toks[i]].every((t) => other.has(t))));
}

async function parseWithTools(transcript, items, model) {
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Utterance: ${transcript}\n\nInventory catalog (id | brand name model category | aliases):\n${catalogOf(items)}` },
  ];
  for (let round = 0; round < 4; round++) {
    const r = await sarvamFetch(CHAT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages, tools: TOOLS, tool_choice: 'auto', max_tokens: 600, temperature: 0 }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`LLM ${r.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error('LLM returned no message');
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      const text = String(msg.content || '').replace(/^```(?:json)?|```$/gm, '').trim();
      const start = text.indexOf('{'); const end = text.lastIndexOf('}');
      if (start < 0 || end < 0) throw new Error('LLM did not return JSON');
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(parsed.lines)) parsed.lines = dropSubsetLines(parsed.lines);
      return parsed;
    }
    messages.push(msg);
    for (const call of calls) {
      let args = {}; try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* ignore */ }
      const results = call.function?.name === 'search_inventory' ? searchInventory(items, args.query || '') : [];
      messages.push({ role: 'tool', tool_call_id: call.id, name: call.function?.name, content: JSON.stringify(results) });
    }
  }
  throw new Error('Tool-calling loop exceeded max rounds');
}

// --- Agent answer (LLM writes the reply from tool-computed shop facts) -------
export function agentSystemPrompt(lang) {
  const langLine = lang === 'en'
    ? 'Reply in English.'
    : 'Reply in the same language/mix as the shopkeeper\'s question (Hindi/Hinglish/English), in simple spoken words a shopkeeper understands.';
  return [
    'You are the AI assistant inside an electrical shop billing app. The shopkeeper asked a question (audio transcribed or typed).',
    langLine,
    'You are given FACTS computed by the app\'s own deterministic tools from the COMPLETE shop data (sales, collections, dues, stock, purchases, returns, expenses, GST). Those tools already did all money arithmetic — NEVER recompute or guess amounts.',
    'Use ONLY the numbers and names present in the facts. If the facts do not contain the answer, say so honestly in one line ("इसका हिसाब मेरे पास नहीं है" / "I don\'t have that in the shop data").',
    'Write a SHORT conversational reply like a human assistant: 2-5 short sentences, or a few short lines. No markdown tables, no headings, no bullet-heavy formatting, no JSON. Mention the key amount first, then the useful detail (which bills/customers/items). Amounts in ₹ exactly as given in facts.',
    'Do not invent customer names, bill numbers or items that are not in the facts.',
  ].join('\n');
}

/** Strip markdown/code-fences/table syntax so the browser shows plain assistant text. */
export function cleanAgentAnswer(text) {
  return String(text || '')
    .replace(/^```[a-z]*\s*$/gmi, '')
    .split('\n')
    .filter((line) => !/^\s*\|.*\|\s*$/.test(line)) // drop markdown table rows
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/^\s*[-*]\s+/, '• '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 2000);
}

async function answerWithLLM(payload, model) {
  const question = String(payload.question || '').trim();
  const facts = payload.facts && typeof payload.facts === 'object' ? payload.facts : {};
  let factsJson = JSON.stringify(facts);
  if (factsJson.length > 14000) factsJson = factsJson.slice(0, 14000);
  const r = await sarvamFetch(CHAT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: agentSystemPrompt(payload.lang === 'en' ? 'en' : 'hi') },
        { role: 'user', content: `Shopkeeper question: ${question}\n\nShop facts (tool-computed, amounts in ₹):\n${factsJson}` },
      ],
      max_tokens: 500, temperature: 0.2,
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`LLM ${r.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);
  const text = cleanAgentAnswer(data.choices?.[0]?.message?.content || '');
  if (!text) throw new Error('LLM returned empty answer');
  return { answer: text };
}

// --- Chat (shopkeeper questions + payment proposals) -------------------------
const CHAT_TOOLS = [
  { type: 'function', function: { name: 'search_customers', description: 'Search customers by spoken name (Hinglish/ASR spellings allowed). Returns matching customer ids and names.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'search_inventory', description: 'Search inventory by brand/item/category phrase. Returns matching items with brand and category.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
];
const CHAT_SYSTEM = [
  'You translate a shopkeeper Hinglish question into structured JSON for a deterministic report engine. You never calculate money yourself.',
  'Reply with ONLY JSON: {"intent":"sales|customer_balance|customer_sales|top_items|collections|top_dues|supplier_dues|stock|low_stock|day_book|ageing|gst_collected","period":"today|yesterday|this_week|this_month|last_month|all|custom","customerId":string|null,"customerName":string|null,"brand":string|null,"category":string|null,"itemQuery":string|null,"fromISO":string|null,"toISO":string|null}. supplier_dues = what we owe suppliers (dena); stock/low_stock = godown quantity; day_book = daily cash movement; ageing = how old is the udhari; gst_collected = GST collected in period.',
  'Period words: aaj/today, kal (yesterday when about sales), is hafte/this week, is mahine/this month, pichhle mahine/last month.',
  'Payment statements like "Lakshman ne paanch hazaar cash diye" are NOT questions: reply {"payment":{"customerId":string|null,"customerName":string|null,"amountPaise":number,"method":"cash|upi|bank|cheque","date":ISOstring}} with amountPaise in integer paise (paanch hazaar rupees = 500000 paise).',
  'Use search_customers/search_inventory tools to resolve spoken names to ids. Never invent ids. customerName only when no id was found.',
].join('\n');

function slimCustomers(customers) {
  return (Array.isArray(customers) ? customers : []).slice(0, 300).map((c) => ({
    id: c.id, name: c.name, aliases: c.aliases || [],
  }));
}

async function parseChatWithTools(transcript, customers, items, model) {
  const messages = [
    { role: 'system', content: CHAT_SYSTEM },
    { role: 'user', content: `Question: ${transcript}\n\nCustomers (id | name | aliases):\n${slimCustomers(customers).map((c) => `${c.id} | ${c.name}${c.aliases.length ? ` | ${c.aliases.join(', ')}` : ''}`).join('\n')}\n\nBrands: ${[...new Set((items || []).map((i) => i.brand).filter(Boolean))].join(', ')}\nCategories: ${[...new Set((items || []).map((i) => i.category).filter(Boolean))].join(', ')}` },
  ];
  for (let round = 0; round < 4; round++) {
    const r = await sarvamFetch(CHAT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages, tools: CHAT_TOOLS, tool_choice: 'auto', max_tokens: 400, temperature: 0 }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`LLM ${r.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error('LLM returned no message');
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      const text = String(msg.content || '').replace(/^```(?:json)?|```$/gm, '').trim();
      const start = text.indexOf('{'); const end = text.lastIndexOf('}');
      if (start < 0 || end < 0) throw new Error('LLM did not return JSON');
      return JSON.parse(text.slice(start, end + 1));
    }
    messages.push(msg);
    for (const call of calls) {
      let args = {}; try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* ignore */ }
      let results = [];
      if (call.function?.name === 'search_customers') {
        const q = norm(args.query || '');
        results = slimCustomers(customers).filter((c) => norm(`${c.name} ${(c.aliases || []).join(' ')}`).includes(q) || q.split(' ').some((t) => t.length > 2 && norm(c.name).includes(t))).slice(0, 5);
      } else if (call.function?.name === 'search_inventory') {
        results = searchInventory(items, args.query || '', 5);
      }
      messages.push({ role: 'tool', tool_call_id: call.id, name: call.function?.name, content: JSON.stringify(results) });
    }
  }
  throw new Error('Chat tool-calling loop exceeded max rounds');
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, configured: Boolean(KEY), model: MODEL });
    // Production hosting: serve the built SPA (dist/) from this same process — no separate static host needed.
    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    if (!KEY) return send(res, 503, { error: 'SARVAM_API_KEY not configured on proxy (set .env.local)' });

    if (req.method === 'POST' && url.pathname === '/api/voice/transcribe') {
      const body = await readBody(req, MAX_AUDIO);
      const r = await sarvamFetch(STT_URL, { method: 'POST', headers: { 'content-type': req.headers['content-type'] || 'multipart/form-data' }, body });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return send(res, r.status >= 400 && r.status < 600 ? r.status : 502, { error: `STT ${r.status}: ${data?.message || data?.error?.message || 'Sarvam error'}` });
      const transcript = data.transcript || data.text || '';
      if (!transcript) return send(res, 502, { error: 'STT returned empty transcript' });
      return send(res, 200, { transcript });
    }

    if (req.method === 'POST' && url.pathname === '/api/voice/parse') {
      const body = await readBody(req, MAX_JSON);
      let payload; try { payload = JSON.parse(body.toString('utf8')); } catch { return send(res, 400, { error: 'invalid JSON' }); }
      const transcript = String(payload.transcript || '').trim();
      if (!transcript) return send(res, 400, { error: 'transcript required' });
      const model = String(payload.model || MODEL).trim() || MODEL;
      const result = await parseWithTools(transcript, payload.items || [], model);
      return send(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/agent/answer') {
      const body = await readBody(req, MAX_JSON);
      let payload; try { payload = JSON.parse(body.toString('utf8')); } catch { return send(res, 400, { error: 'invalid JSON' }); }
      const question = String(payload.question || '').trim();
      if (!question) return send(res, 400, { error: 'question required' });
      const model = String(payload.model || MODEL).trim() || MODEL;
      const result = await answerWithLLM(payload, model);
      return send(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/chat/parse') {
      const body = await readBody(req, MAX_JSON);
      let payload; try { payload = JSON.parse(body.toString('utf8')); } catch { return send(res, 400, { error: 'invalid JSON' }); }
      const transcript = String(payload.transcript || '').trim();
      if (!transcript) return send(res, 400, { error: 'transcript required' });
      const model = String(payload.model || MODEL).trim() || MODEL;
      const result = await parseChatWithTools(transcript, payload.customers || [], payload.items || [], model);
      return send(res, 200, result);
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 500, { error: e?.name === 'AbortError' ? 'Sarvam request timed out' : String(e?.message || e) });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  server.listen(port, () => console.log(`voice proxy on http://localhost:${port} configured=${Boolean(KEY)} model=${MODEL}`));
}
