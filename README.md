# Electrical Bill App

Search electrical inventory, build a quantity-wise bill, and print an **80mm thermal receipt**.
Local-first web app (no server, works offline as a PWA) built for a single shop counter.
See the build plan for the voice / reasoning-model agent and mobile roadmap — the domain
core in `src/core/` is framework-free TypeScript so it can be reused in a React Native app.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests for money / search / bill math / receipt
npm run build    # production build in dist/
npm run proxy    # voice proxy (only needed for 🎙 voice billing), port 8787
```

## Host it free on Render (frontend + proxy in one service)

`server/proxy.mjs` serves the built SPA from `dist/` **and** the `/api/*` Sarvam endpoints, so a
single Node web service hosts everything (`npm start`, honors `$PORT`). `render.yaml` is the
Render Blueprint (free plan):

1. Push this repo to GitHub (private is fine).
2. [render.com](https://render.com) → sign up / log in with GitHub → **New → Blueprint** → select this repo.
3. When prompted, set env var **`SARVAM_API_KEY`** = the value from your local `.env.local` (never commit it).
4. Deploy. First request after ~15 min idle spins the free service up again (~1 min wake-up);
   the bill/khata data itself lives in each browser's localStorage, as locally.

Notes: without `SARVAM_API_KEY` the app still works — voice/LLM-chat fall back to offline typing —
but the 🤖 AI chat agent's LLM replies need the key. Never put the key in frontend env vars
(`VITE_*`); it belongs only in the server environment.

## Voice billing (Sarvam)

Tap **🎙 Speak items**, say e.g. *"Ramesh ke liye Anchor ka switch do, tube light chaar add karo"*
(max 25s), review the matched items with quantities — and the customer name
extracted from speech, editable in the confirmation panel — adjust if needed, then
**Add to bill** and print as usual. Nothing is added or printed without your tap.
The seller is always **Rajasthan Electricals** (Settings → Seller name); speech never changes it.
For the final bill you can also say *"EB1042 ka pakka bill, pankha do mila, switch teen"* — the
shopkeeper confirms the कच्चा number (editable in the panel) and the found quantities, and the
पक्का बिल is built linked to that कच्चा bill (see First use, step 3). Saying *zero* for an item
marks it not found.

Voice needs the local proxy, which holds your Sarvam key server-side:

1. Rotate/regenerate the key in the Sarvam dashboard (any key shared in chat/docs
   must be treated as exposed), then put the new value in `.env.local`
   (gitignored, never commit): `SARVAM_API_KEY=...`
2. Run two terminals: `npm run proxy` and `npm run dev`.
3. STT model is Sarvam `saaras:v4` (REST cap 30s/audio); the reasoning model
   (default `sarvam-105b-conversations`, tool calling over the inventory) and the
   STT mode are configurable under **Settings → Voice billing**.

If the proxy/network is down, typing a sentence in the voice bar gives the same
flow, and normal text search + printing keep working fully offline.

## Khata (उधारी), payments and the पूछें chatbot

- **खाता tab**: every customer (created automatically from the name/phone on saved bills) with
  bought / paid / balance-due, colour-coded by age of the oldest due (Settings → overdue days).
  Customers whose ledger is all-zero (no पक्का bill/payment/वापसी/opening of any value — e.g. left
  behind when their bill was deleted, or only a ₹0 bill remains) are hidden instead of showing as ₹0/₹0 ghosts; a settled
  customer with real entries still shows as साफ़ ✓. Pure ghosts (no bill references either) are
  deleted from storage automatically on load, and Khata offers **खाली ग्राहक हटाएँ** to delete the
  rest (e.g. कच्चा-only masters) after a confirm — same for suppliers via **खाली सप्लायर हटाएँ**.
  Tap a customer for the full statement (bills + payments, running balance).
- **पेमेंट जोड़ें**: manual form (customer, ₹ amount, date, Cash/UPI/Bank/Cheque). Payments settle
  the customer's oldest पक्का bills first (FIFO); overpayment becomes advance. कच्चा bills never
  count as sales/dues. Bill rows in सहेजे गए बिल show `बाकी ₹…` when anything is still due.
- **💬 पूछें chatbot** (floating button, Settings toggle): ask by voice or text, e.g.
  *"Lakshman Garhwala ko Anchor ka kitna becha?"*, *"आज कितने की बिक्री हुई?"*,
  *"is mahine Lakshman ka baki kitna hai?"*. The Sarvam model (via the same proxy,
  `POST /api/chat/parse`) only translates the question into filters — all money math is done
  deterministically in `src/core/chat.ts` + `src/core/ledger.ts`, and an offline Hinglish
  parser (`src/core/chatParse.ts`) covers text questions when the proxy is down.
  Saying a payment — *"Lakshman ne paanch hazaar cash diye"* — proposes a payment that is
  saved only after you tap confirm. Ambiguous names (Lakshman vs Laxman) show candidate chips.
- Backup export now includes bills + customers + payments; importing an old bills-only JSON still works.

## Bizi-style auto hisab-kitab (no Bizi licence needed)

The app now covers the slice of Bizi (GST accounting) a small wholesaler actually uses:

- **Automatic entries**: saving/printing a पक्का bill auto-posts the khata debit (with a due date =
  bill date + customer credit days, Settings → default credit days), stock-out and GST register line.
  कच्चा pickup slips never touch khata/stock. Payments auto-settle oldest dues first; an advance
  settles the next bill automatically; खाते में "रसीद" prints a जमा रसीद. Sales returns (वापसी) credit
  the khata and put stock back.
- **सप्लायर खाता (देना)**: purchase entry (सप्लायर, माल, दर/मात्रा) + supplier payments, same FIFO rules.
- **स्टॉक**: set शुरुआती स्टॉक on an item; purchases add, पक्का sales deduct, returns add back;
  low-stock alerts and a stock-match adjustment (गिनती के बाद फर्क) live in Khata → स्टॉक.
- **रोज़मेल व रिपोर्ट** (in Khata): derived day-book cash (opening + collections − supplier payments −
  expenses like निकासी), outstanding ageing by due date (0-30/31-60/61-90/90+) with one-tap
  WhatsApp reminders, monthly GST register (CGST/SGST same-state, IGST other state — needs shop
  state in Settings and customer state/GSTIN), CSV exports for the CA / manual Bizi use, and
  opening-balance import from a Bizi/Excel CSV (party name, phone, balance, Dr/Cr, type…).
  Bizi has no public API, so interop is CSV-based by design; the app stays the source of truth.
- **Chatbot** also answers supplier dues, stock/low-stock, day-book cash, ageing and GST collected.
- **बिल हटाने पर सफ़ाई (deletion cascade)**: the bill's own ledger entry, stock-out, GST line and
  day-book sale are derived from the bills list, so deleting the bill removes them everywhere
  automatically. The stored fallout is cleaned explicitly (`deleteBillCascade` in `src/core/bills.ts`):
  deleting a **पक्का** deletes its वापसी/credit notes (khata credit + stock-in gone), keeps payments
  but clears their bill link (cash settles FIFO/as advance), and unlinks its कच्चा back to
  `returned` so a fresh पक्का can be made. Deleting a **कच्चा** cascades to its linked पक्का (one
  pair per number) with the same cleanup. The delete confirm in Bills spells out exactly what will
  happen. Bills deleted before this cleanup existed are healed on load
  (`pruneOrphanedBillLinks`): dangling links unlinked, orphan वापसी dropped.

## First use

1. Open **Inventory** — a sample JSON inventory (switches, tubelights, fans, wires, MCBs…)
   is seeded from `public/inventory.json`. Edit prices, add your real items, deactivate old ones.
2. Open **Settings** — shop name/address/phone/GSTIN, tax %, whether prices include tax.
3. On the **Bill** tab: search (try `tubelight`, `16a switch`, `pankha`), tap **Add +**,
   adjust quantity/rate, optionally type the customer name/phone (or say it — see Voice above).
   Every new bill starts as a **कच्चा बिल** (what the customer asked for):
   - **💾 कच्चा बिल सेव करें** — save without printing, or
   - **🖨 गोदाम पर्ची प्रिंट करें** — save *and* print the warehouse picking slip (one record):
     requested quantities with a blank **मिला:** box per line, no rates/totals. Give the slip
     to the servant; he writes the actually-found quantity against each item on the paper.
   - When he returns with the items, open the **Bills** tab → the कच्चा bill waits in the
     **गोदाम में भेजे गए कच्चे बिल** queue. Tap **✓ सर्वेंट लौट आया** — only then can the final
     bill be made (the app blocks पक्का creation before this).
   - Tap **पक्का बिल बनाएँ →** on the queue row, or on the Bill tab use
     **पक्का बिल बनाएँ (कच्चा नंबर डालें)** / speak *"EB1042 ka pakka bill, pankha do mila"*:
     the app finds the कच्चा bill by number, links the new **पक्का बिल** to it (**same bill
     number**), pre-fills lines at requested quantities — then edit quantities to the found
     ones (steppers, or the spoken found quantities; 0 = not found) and **🖨 पक्का बिल प्रिंट करें**.
     The पक्का receipt shows the found quantities/totals with a `कच्चा बिल #… के विरुद्ध` line,
     and the कच्चा bill leaves the queue marked completed. The bill number is consumed once,
     by the कच्चा bill. There is exactly one पक्का per कच्चा.
   The printed output is the 80mm preview (*गोदाम पर्ची देखें* / *80mm रसीद देखें*).
4. Every saved bill appears in the **Bills** tab — the common place for all bills on this
   laptop. Search by bill #, customer or date; View/Print a saved bill as-is, **Copy to new
   bill** to reuse it as a fresh editable bill, or Delete it (deleting never renumbers others; see the deletion-cascade rules under "Bizi-style auto hisab-kitab").

All data (inventory edits, draft bill, saved bills under the `eb_history_v1` key, settings) is
stored in the browser's `localStorage` on this device. Use **Bills → Export all bills (JSON)**
for a backup (Import restores/merges by bill id) — also the migration path if bills ever move
to a shared server. If browser storage fills up, saving shows an error and keeps the bill on
screen instead of losing it.

## Tests

    npm test         # vitest: core money/search/bill/print, storage, voice, proxy, components, App flows (jsdom)

Tests live in `tests/` mirroring `src/` (see the table in
`.cursor/rules/testing-discipline.mdc`). That rule is always-on for agents:
**every code change must add/update/remove tests in the same change, and
`npm test` + `npm run build` must be green before any task is reported done.**

## Printing tips (80mm thermal)

- In the print dialog choose your thermal printer, paper 80mm, margins **None**.
- If the receipt is cut off, set the printer driver to 80mm width and scale 100%.

## Layout

- `src/core/` — types, money (integer paise), fuzzy search, bill math, receipt model (pure TS)
- `src/data/storage.ts` — localStorage persistence + inventory validation
- `src/components/` — search/bill UI, qty stepper, receipt preview, inventory & settings forms
- `public/inventory.json` — seed inventory (same `Item` shape later maps 1:1 to a DB table)
