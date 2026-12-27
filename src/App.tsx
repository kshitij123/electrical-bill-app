import { tr, useLang, LanguageProvider, LanguageSwitcher } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addItem, applyFoundQuantities, billTotals, removeLine, setQty, setRate } from './core/bill';
import { formatINR } from './core/money';
import { buildDocument, buildPaymentReceipt, type Receipt } from './core/print';
import { categoriesOf, searchItems } from './core/search';
import { DEFAULT_SELLER_NAME, billKindOf, emptyBill, isKaccha, type Bill, type Item, type Settings } from './core/types';
import { cloneForPakka, deleteBillCascade, filterBills, findPakkaFor, findSourceBillByNumber, isPakkaGateOpen, markKacchaCompleted, newBillId, parseBillReference, pruneOrphanedBillLinks, upsertBillInto } from './core/bills';
import {
  deleteBillWithCascade, loadCustomers, loadDraft, loadExpenses, loadHistory, loadInventory, loadNextBillNumber, loadPayments, loadPurchases, loadReturns, loadSettings, loadStockAdjustments, loadSupplierPayments, loadSuppliers, newId, newPaymentId,
  saveCustomers, saveDraft, saveExpenses, saveHistory, saveInventory, saveNextBillNumber, savePayments, savePurchases, saveReturns, saveSettings, saveStockAdjustments, saveSupplierPayments, saveSuppliers, upsertBill, validateBills, validateCustomers, validateExpenses, validateInventory, validatePayments, validatePurchases, validateReturns, validateStockAdjustments, validateSupplierPayments, validateSuppliers,
  type LedgerBackup,
} from './data/storage';
import { deriveCustomers, findOrCreateCustomer, mergeCustomers as mergeCustomerRecords, pruneEmptyCustomers, pruneEmptySuppliers } from './core/customers';
import { billAmountPaise, computeLedger, shopTotals } from './core/ledger';
import KhataView from './components/KhataView';
import ChatPanel from './components/ChatPanel';
import type { PaymentDraft } from './components/PaymentEntry';
import { parseOpeningCsv } from './core/csv';
import type { VoiceParseResult } from './voice/types';
import InventoryEditor from './components/InventoryEditor';
import VoiceBar from './components/VoiceBar';
import VoiceConfirmPanel, { type ConfirmedParties, type ConfirmedVoiceLine } from './components/VoiceConfirmPanel';
import QtyStepper from './components/QtyStepper';
import ReceiptPreview from './components/ReceiptPreview';
import SettingsForm from './components/SettingsForm';

type View = 'bill' | 'inventory' | 'settings' | 'bills' | 'khata';

function AppInner() {
  const { lang } = useLang();
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [bill, setBill] = useState<Bill>(() => loadDraft(settings));
  // Load-time healing: bills/payments/returns saved by older versions may still
  // reference bills deleted before cascade cleanup existed — prune those links once here.
  const [history, setHistory] = useState<Bill[]>(() => pruneOrphanedBillLinks({ bills: loadHistory(), payments: [], returns: [] }).bills);
  const [customers, setCustomers] = useState<import('./core/types').Customer[]>(() => {
    const stored = loadCustomers();
    const base = stored.length ? stored : deriveCustomers(loadHistory());
    // Delete old ₹0 ghost masters (no entries, no bill references) from storage on load.
    return pruneEmptyCustomers(base, loadHistory(), loadPayments(), loadReturns());
  });
  const [payments, setPayments] = useState<import('./core/types').Payment[]>(() => pruneOrphanedBillLinks({ bills: loadHistory(), payments: loadPayments(), returns: [] }).payments);
  const [chatOpen, setChatOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<import('./core/types').Supplier[]>(() => pruneEmptySuppliers(loadSuppliers(), loadPurchases(), loadSupplierPayments()));
  const [purchases, setPurchases] = useState<import('./core/types').Purchase[]>(() => loadPurchases());
  const [supplierPayments, setSupplierPayments] = useState<import('./core/types').SupplierPayment[]>(() => loadSupplierPayments());
  const [returns, setReturns] = useState<import('./core/types').SalesReturn[]>(() => pruneOrphanedBillLinks({ bills: loadHistory(), payments: [], returns: loadReturns() }).returns);
  const [stockAdjustments, setStockAdjustments] = useState<import('./core/types').StockAdjustment[]>(() => loadStockAdjustments());
  const [expenses, setExpenses] = useState<import('./core/types').Expense[]>(() => loadExpenses());
  const [printOverride, setPrintOverride] = useState<Receipt | null>(null);
  const [khataEntryCustomerId, setKhataEntryCustomerId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>('bill');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [brand, setBrand] = useState('All');
  const [showPreview, setShowPreview] = useState(false);
  const [toast, setToast] = useState('');
  const [voiceResult, setVoiceResult] = useState<VoiceParseResult | null>(null);
  const [billsQuery, setBillsQuery] = useState('');
  const [viewBill, setViewBill] = useState<Bill | null>(null);
  const [printBill, setPrintBill] = useState<Bill | null>(null);
  const [pakkaNumber, setPakkaNumber] = useState('');
  const [showPakkaEntry, setShowPakkaEntry] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const billsImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void loadInventory().then((inv) => { if (alive) { setItems(inv); setLoaded(true); } });
    return () => { alive = false; };
  }, []);
  useEffect(() => { saveCustomers(customers); }, [customers]);
  useEffect(() => { saveSuppliers(suppliers); }, [suppliers]);
  useEffect(() => { savePurchases(purchases); }, [purchases]);
  useEffect(() => { saveSupplierPayments(supplierPayments); }, [supplierPayments]);
  useEffect(() => { saveReturns(returns); }, [returns]);
  useEffect(() => { saveStockAdjustments(stockAdjustments); }, [stockAdjustments]);
  useEffect(() => { saveExpenses(expenses); }, [expenses]);
  useEffect(() => { savePayments(payments); }, [payments]);
  useEffect(() => { saveDraft(bill); }, [bill]);
  useEffect(() => { saveSettings(settings); }, [settings]);
  useEffect(() => { if (loaded) saveInventory(items); }, [items, loaded]);
  useEffect(() => {
    const done = () => { setPrintBill(null); setPrintOverride(null); };
    window.addEventListener('afterprint', done);
    return () => window.removeEventListener('afterprint', done);
  }, []);

  const totals = useMemo(() => billTotals(bill, settings), [bill, settings]);
  const dash = useMemo(() => shopTotals(history, payments, customers, settings), [history, payments, customers, settings]);
  const remainingByBillId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of customers) {
      for (const a of computeLedger(c, history, payments, settings, returns, lang).allocations) {
        if (a.bill.id) map.set(a.bill.id, a.remainingPaise);
      }
    }
    return map;
  }, [customers, history, payments, settings, returns, lang]);
  const receipt = useMemo(() => buildDocument(bill, settings, lang), [bill, settings, lang]);
  const printReceipt = useMemo(() => printOverride ?? buildDocument(printBill ?? bill, settings, lang), [printOverride, printBill, bill, settings, lang]);
  const isPakkaDraft = billKindOf(bill) === 'pakka';
  const voiceKacchaItemIds = useMemo(() => {
    const ref = voiceResult?.referenceBillNumber;
    if (!ref) return undefined;
    const k = findSourceBillByNumber(history, ref);
    return k?.lines.map((l) => l.itemId);
  }, [voiceResult, history]);
  const filteredBills = useMemo(() => filterBills(history, billsQuery), [history, billsQuery]);
  const cats = useMemo(() => categoriesOf(items), [items]);
  const brands = useMemo(() => ['All', ...Array.from(new Set(items.filter((i) => i.active).map((i) => i.brand))).sort()], [items]);
  const results = useMemo(
    () => searchItems(items, query, category).filter((i) => brand === 'All' || i.brand === brand),
    [items, query, category, brand],
  );

  const notify = (m: string) => { setToast(m); window.setTimeout(() => setToast(''), 3500); };

  const freshBill = (number: number): Bill =>
    emptyBill(number, undefined, { sellerName: settings.sellerName?.trim() || DEFAULT_SELLER_NAME });

  /**
   * Snapshot + upsert into the common Bills store (this laptop's localStorage). Null on quota failure — bill stays on screen.
   * पक्का bills are guarded by the servant gate and never consume a new bill number (their कच्चा already did);
   * first पक्का save also marks its कच्चा completed in the same write.
   */
  const persistBill = (source: Bill, printing: boolean, patch?: Partial<Bill>): Bill | null => {
    const kind = billKindOf(source);
    if (kind === 'pakka') {
      if (!source.sourceBillId && !source.referenceBillNumber) {
        notify(tr(lang, "पक्का बिल बनाने से पहले कच्चा बिल # डालें या आवाज़ से बताएँ।")); return null;
      }
      if (source.sourceBillId) {
        const kaccha = history.find((b) => b.id === source.sourceBillId);
        if (!kaccha || !isPakkaGateOpen(kaccha)) {
          notify(tr(lang, "पहले सर्वेंट लौट आया ✓ दबाएँ — उसके बाद ही पक्का बिल बनेगा।")); return null;
        }
      }
    }
    const firstSave = !source.id;
    // Resolve/create the customer master record for khata identity (snapshots stay free-text for print).
    let resolvedCustomerId = source.customerId;
    let resolvedCustomer: import('./core/types').Customer | undefined;
    const partyName = (patch?.customerName ?? source.customerName ?? '').trim();
    const partyPhone = (patch?.customerPhone ?? source.customerPhone ?? '').trim();
    let pendingCustomers: import('./core/types').Customer[] | null = null;
    if (!resolvedCustomerId && (partyName || partyPhone)) {
      const res = findOrCreateCustomer(customers, partyName, partyPhone);
      if (res.customer) {
        resolvedCustomerId = res.customer.id;
        resolvedCustomer = res.customer;
        // Deferred until the bill save below succeeds — a failed save must not
        // leave a ghost customer with a ₹0/₹0 ledger behind.
        if (res.customers !== customers) pendingCustomers = res.customers;
      }
    }
    if (!resolvedCustomer && source.customerId) resolvedCustomer = customers.find((c) => c.id === source.customerId);
    const saveTotals = billTotals({ ...source, ...patch }, settings);
    const creditDays = resolvedCustomer?.creditDays ?? settings.defaultCreditDays ?? 30;
    const snapshot: Bill = {
      ...source,
      ...patch,
      id: source.id ?? newBillId({ ...source, kind }, settings.billPrefix),
      kind,
      sellerName: settings.sellerName?.trim() || DEFAULT_SELLER_NAME,
      // Resolved from the MERGED bill (patch may carry party/lines edits).
      customerName: (patch?.customerName ?? source.customerName)?.trim() ?? '',
      customerPhone: (patch?.customerPhone ?? source.customerPhone)?.trim() ?? '',
      customerId: resolvedCustomerId,
      totalPaise: saveTotals.totalPaise,
      taxablePaise: saveTotals.taxablePaise,
      taxPaise: saveTotals.taxPaise,
      dueDateISO: new Date(Date.now() + Math.max(0, creditDays) * 86400000).toISOString(),
      savedAt: source.savedAt ?? new Date().toISOString(),
      status: printing ? 'printed' : 'saved',
      lines: (patch?.lines ?? source.lines).map((l) => ({ ...l })),
    };
    let next = upsertBillInto(history, snapshot);
    if (kind === 'pakka' && firstSave && snapshot.sourceBillId) next = markKacchaCompleted(next, snapshot);
    const ok = saveHistory(next);
    setHistory(next);
    if (!ok) {
      notify(tr(lang, "सेव नहीं हो पाया — ब्राउज़र स्टोरेज भर गया है। सहेजे गए बिल खोलकर निर्यात करें, फिर कोशिश करें।"));
      return null;
    }
    if (pendingCustomers) setCustomers(pendingCustomers);
    // Bill number is consumed once — by the कच्चा bill's first save.
    if (firstSave && kind === 'kaccha') saveNextBillNumber(source.number + 1);
    return snapshot;
  };

  const nextFreshBill = (): Bill => freshBill(loadNextBillNumber());

  const handleSave = () => {
    if (bill.lines.length === 0) { notify(tr(lang, "सेव करने से पहले कम से कम एक सामान जोड़ें।")); return; }
    const saved = persistBill(bill, false);
    if (!saved) return;
    if (isPakkaDraft) {
      setBill(nextFreshBill());
      setShowPreview(false);
      notify(tr(lang, `पक्का बिल #${settings.billPrefix}${saved.number} सेव हो गया — कच्चे बिल से लिंक। नया कच्चा बिल शुरू।`));
    } else {
      setBill(freshBill(bill.number + 1));
      setShowPreview(false);
      notify(tr(lang, `कच्चा बिल #${settings.billPrefix}${saved.number} सेव हो गया। नया बिल #${settings.billPrefix}${saved.number + 1} शुरू।`));
    }
  };

  /** कच्चा → गोदाम पर्ची (picking slip); पक्का → customer receipt. One record either way. */
  const handlePrint = () => {
    if (bill.lines.length === 0) { notify(tr(lang, "प्रिंट करने से पहले कम से कम एक सामान जोड़ें।")); return; }
    if (isPakkaDraft) {
      const saved = persistBill(bill, true);
      if (!saved) return;
      setPrintBill(saved);
      window.setTimeout(() => { try { window.print(); } catch { /* window gone (test teardown) */ } }, 60);
      setBill(nextFreshBill());
      setShowPreview(false);
      notify(tr(lang, `पक्का बिल #${settings.billPrefix}${saved.number} प्रिंट पर भेजा गया — कच्चे बिल से लिंक।`));
      return;
    }
    const saved = persistBill(bill, true, { warehouseState: 'sent', sentAt: new Date().toISOString() });
    if (!saved) return;
    setPrintBill(saved);
    window.setTimeout(() => { try { window.print(); } catch { /* window gone (test teardown) */ } }, 60);
    setBill(freshBill(bill.number + 1));
    setShowPreview(false);
    notify(tr(lang, `गोदाम पर्ची (कच्चा बिल #${settings.billPrefix}${saved.number}) प्रिंट हो गई — सर्वेंट को दें। “सहेजे गए बिल” में गोदाम कतार में दिखेगी।`));
  };

  /** Print a previously saved bill exactly as stored — no duplicate record, no renumbering. कच्चा prints its picking slip. */
  const printSavedBill = (b: Bill) => {
    setPrintBill(b);
    window.setTimeout(() => { try { window.print(); } catch { /* window gone (test teardown) */ } }, 60);
  };

  /** Servant gate: confirm the servant is back with the found items — only then may a पक्का bill be started. */
  const markServantReturned = (b: Bill) => {
    if (!b.id) return;
    if (!window.confirm(tr(lang, `सर्वेंट पर्ची (#${settings.billPrefix}${b.number}) लेकर लौट आया है? सामान मिल गया है?`))) return;
    const updated: Bill = { ...b, warehouseState: 'returned', servantReturnedAt: new Date().toISOString() };
    const res = upsertBill(history, updated);
    setHistory(res.history);
    if (res.ok) setViewBill((prev) => (prev?.id === updated.id ? updated : prev));
    notify(res.ok
      ? tr(lang, `सर्वेंट लौट आया ✓ — अब #${settings.billPrefix}${b.number} का पक्का बिल बन सकता है।`)
      : tr(lang, "हो नहीं पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।"));
  };

  const discardCurrentDraftIfAny = (forNumber: number): boolean => {
    if (bill.lines.length > 0 && !(billKindOf(bill) === 'pakka' && bill.number === forNumber)) {
      return window.confirm(tr(lang, `अभी खुले बिल #${settings.billPrefix}${bill.number} में सामान है। उसे छोड़कर पक्का बिल #${settings.billPrefix}${forNumber} शुरू करें?`));
    }
    return true;
  };

  /**
   * Start a linked पक्का draft from its कच्चा number (typed or spoken).
   * foundOverrides set actually-found quantities; extraLines are spoken items not on the कच्चा.
   * Returns true when a पक्का draft became the open bill.
   */
  const startPakkaBill = (
    ref: unknown,
    foundOverrides: { itemId: string; qty: number; ratePaise?: number }[] = [],
    extraLines: ConfirmedVoiceLine[] = [],
  ): boolean => {
    const n = parseBillReference(ref);
    if (n === null) { notify(tr(lang, "सही कच्चा बिल नंबर डालें — जैसे 1042 या EB1042।")); return false; }
    // Explicit कच्चा, or the original pre-feature saved bill for this number (legacy EB1045 etc.).
    let kaccha = findSourceBillByNumber(history, n);
    if (!kaccha) {
      if (!window.confirm(tr(lang, `#${settings.billPrefix}${n} का कच्चा बिल इस लैपटॉप पर नहीं मिला। बिना लिंक पक्का बिल बनाएँ?`))) return false;
      if (!discardCurrentDraftIfAny(n)) return false;
      let draft = emptyBill(n, undefined, { sellerName: settings.sellerName, customerName: bill.customerName, customerPhone: bill.customerPhone }, 'pakka');
      draft = { ...draft, referenceBillNumber: String(n) };
      for (const { item, qty, ratePaise } of extraLines) {
        if (qty <= 0) continue;
        draft = setQty(addItem(draft, item, ratePaise), draft.lines.length - 1, qty);
      }
      setBill(draft);
      setView('bill');
      notify(tr(lang, `बिना लिंक पक्का बिल #${settings.billPrefix}${n} शुरू — कच्चा नंबर नोट कर लिया गया।`));
      return true;
    }
    const existingPakka = findPakkaFor(history, kaccha);
    if (existingPakka) {
      setView('bills');
      setViewBill(existingPakka);
      notify(tr(lang, `#${settings.billPrefix}${n} का पक्का बिल पहले से बना है — वही खोल दिया गया है।`));
      return false;
    }
    if (!isKaccha(kaccha) && !isPakkaGateOpen(kaccha)) {
      // Legacy saved bill (before the कच्चा feature): it was never in the warehouse
      // queue, so there is no "सर्वेंट लौट आया" button for it — ask here instead.
      if (!window.confirm(tr(lang, `#${settings.billPrefix}${n} का पुराना सेव बिल मिला है। सर्वेंट लौट आया है और सामान मिल गया है? हाँ कहने पर इसी बिल से पक्का बिल बनेगा।`))) {
        notify(tr(lang, "पक्का बिल नहीं बना — सर्वेंट के लौटने पर फिर कोशिश करें।"));
        return false;
      }
      const updated: Bill = { ...kaccha, warehouseState: 'returned', servantReturnedAt: new Date().toISOString() };
      const res = upsertBill(history, updated);
      setHistory(res.history);
      if (!res.ok) { notify(tr(lang, "सेव नहीं हो पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।")); return false; }
      kaccha = updated;
    } else if (!isPakkaGateOpen(kaccha)) {
      setView('bills');
      setViewBill(kaccha);
      notify(tr(lang, `#${settings.billPrefix}${n} अभी गोदाम में है — पहले “सर्वेंट लौट आया ✓” दबाएँ, फिर पक्का बिल बनेगा।`));
      return false;
    }
    if (!discardCurrentDraftIfAny(n)) return false;
    let draft = applyFoundQuantities(cloneForPakka(kaccha), foundOverrides);
    // Spoken prices on कच्चा items update those lines' rates; unspoken lines keep the कच्चा snapshot rate.
    for (const o of foundOverrides) {
      if (!o.ratePaise || o.ratePaise <= 0) continue;
      const idx = draft.lines.findIndex((l) => l.itemId === o.itemId);
      if (idx >= 0) draft = setRate(draft, idx, o.ratePaise);
    }
    const onKaccha = new Set(kaccha.lines.map((l) => l.itemId));
    for (const { item, qty, ratePaise } of extraLines) {
      if (onKaccha.has(item.id) || qty <= 0) continue; // known items already handled as found-overrides
      const idx = draft.lines.findIndex((l) => l.itemId === item.id && l.ratePaise === ratePaise);
      draft = idx >= 0 ? setQty(draft, idx, draft.lines[idx].qty + qty) : setQty(addItem(draft, item, ratePaise), draft.lines.length - 1, qty);
    }
    setBill(draft);
    setView('bill');
    setShowPakkaEntry(false);
    setPakkaNumber('');
    notify(tr(lang, `पक्का बिल #${settings.billPrefix}${n} शुरू — कच्चे बिल से लिंक। मिला हुआ सामान जाँचकर प्रिंट करें।`));
    return true;
  };

  const copyToNewBill = (b: Bill) => {
    const base = freshBill(loadNextBillNumber());
    setBill({
      ...base,
      sellerName: b.sellerName?.trim() || DEFAULT_SELLER_NAME,
      customerName: b.customerName ?? '',
      customerPhone: b.customerPhone ?? '',
      lines: b.lines.map((l) => ({ ...l })),
      discountPaise: b.discountPaise,
    });
    setViewBill(null);
    setView('bill');
    notify(tr(lang, `बिल #${settings.billPrefix}${b.number} नए बिल #${settings.billPrefix}${base.number} में कॉपी हो गया — सेव किया बिल वैसा ही रहेगा।`));
  };

  const removeSavedBill = (b: Bill) => {
    if (!b.id) return;
    // Preview the cascade so the confirm says exactly what else will be cleaned.
    const preview = deleteBillCascade({ bills: history, payments, returns }, b.id);
    const extras = [
      preview.deletedBillIds.length > 1 ? tr(lang, "इसके साथ जुड़ा पक्का बिल भी हटेगा।") : '',
      preview.deletedReturnIds.length ? tr(lang, "इस बिल की वापसी (credit note) भी हटेगी — खाता और स्टॉक में उसका असर खत्म हो जाएगा।") : '',
      preview.unlinkedPaymentIds.length ? tr(lang, "इस बिल से जुड़े पेमेंट का लिंक हटेगा; पेमेंट रहेगा और बाकी खाते में जुड़ेगा।") : '',
    ].filter(Boolean).join(' ');
    if (!window.confirm(tr(lang, `सेव किया बिल #${settings.billPrefix}${b.number} हटाएँ? यह वापस नहीं आएगा।`) + (extras ? ` ${extras}` : ''))) return;
    const res = deleteBillWithCascade({ bills: history, payments, returns }, b.id);
    if (!res.ok) { notify(tr(lang, "हट नहीं पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।")); return; }
    setHistory(res.result.bills);
    setPayments(res.result.payments);
    setReturns(res.result.returns);
    if (viewBill && res.result.deletedBillIds.includes(viewBill.id ?? '')) setViewBill(null);
    notify(tr(lang, `बिल #${settings.billPrefix}${b.number} हटा दिया गया।`));
  };

  const addPayment = (draft: PaymentDraft, source: 'manual' | 'voice' = 'manual') => {
    const now = new Date().toISOString();
    const payment: import('./core/types').Payment = {
      id: newPaymentId(), customerId: draft.customerId, amountPaise: draft.amountPaise,
      date: draft.date || now, method: draft.method, note: draft.note || undefined,
      billId: draft.billId, source, createdAt: now, updatedAt: now,
    };
    const next = [payment, ...payments];
    if (!savePayments(next)) { notify(tr(lang, "पेमेंट सेव नहीं हो पाया — ब्राउज़र स्टोरेज भर गया है।")); return; }
    setPayments(next);
    const cust = customers.find((c) => c.id === draft.customerId);
    const ledger = cust ? computeLedger(cust, history, next, settings, returns) : null;
    notify(ledger ? tr(lang, `${formatINR(draft.amountPaise)} जमा हुआ — ${cust?.name} का बाकी अब ${formatINR(ledger.duePaise)}${ledger.advancePaise > 0 ? ` (एडवांस ${formatINR(ledger.advancePaise)})` : ''}।`) : tr(lang, "पेमेंट जोड़ दिया गया।"));
  };

  const deletePayment = (id: string) => {
    const next = payments.filter((p) => p.id !== id);
    if (!savePayments(next)) { notify(tr(lang, "पेमेंट हट नहीं पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।")); return; }
    setPayments(next);
    notify(tr(lang, "पेमेंट हटा दिया गया। खाते का बाकी बदल गया है।"));
  };

  /** Explicit user action from Khata: delete empty (₹0, no-entry) customers; also clears any कच्चा bill's link to them. */
  const deleteCustomers = (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const nextCustomers = customers.filter((c) => !idSet.has(c.id));
    const nextBills = history.map((b) => (b.customerId && idSet.has(b.customerId) ? { ...b, customerId: undefined } : b));
    if (!saveCustomers(nextCustomers) || !saveHistory(nextBills)) { notify(tr(lang, "हट नहीं पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।")); return; }
    setCustomers(nextCustomers);
    setHistory(nextBills);
  };

  const deleteSuppliers = (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const next = suppliers.filter((s) => !idSet.has(s.id));
    if (!saveSuppliers(next)) { notify(tr(lang, "हट नहीं पाया — ब्राउज़र स्टोरेज उपलब्ध नहीं है।")); return; }
    setSuppliers(next);
  };

  const mergeCustomers = (primaryId: string, duplicateId: string) => {
    const nextCustomers = mergeCustomerRecords(customers, primaryId, duplicateId);
    const nextBills = history.map((b) => (b.customerId === duplicateId ? { ...b, customerId: primaryId } : b));
    const nextPayments = payments.map((p) => (p.customerId === duplicateId ? { ...p, customerId: primaryId, updatedAt: new Date().toISOString() } : p));
    if (!saveCustomers(nextCustomers) || !savePayments(nextPayments) || !saveHistory(nextBills)) { notify(tr(lang, "मिलाना सेव नहीं हो पाया।")); return; }
    setCustomers(nextCustomers); setPayments(nextPayments); setHistory(nextBills);
  };

  const saveSupplier = (s: import('./core/types').Supplier): import('./core/types').Supplier => {
    setSuppliers((prev) => {
      const next = [...prev.filter((x) => x.id !== s.id), s];
      saveSuppliers(next);
      return next;
    });
    return s;
  };

  const savePurchase = (purchase: import('./core/types').Purchase) => {
    const next = [purchase, ...purchases];
    if (!savePurchases(next)) { notify(tr(lang, "खरीद सेव नहीं हो पाई — स्टोरेज भर गया है।")); return; }
    setPurchases(next);
  };

  const saveSupplierPayment = (pay: import('./core/types').SupplierPayment) => {
    const next = [pay, ...supplierPayments];
    if (!saveSupplierPayments(next)) { notify(tr(lang, "पेमेंट सेव नहीं हो पाया।")); return; }
    setSupplierPayments(next);
    notify(tr(lang, `${formatINR(pay.amountPaise)} सप्लायर को दिया गया।`));
  };

  const saveReturn = (r: Omit<import('./core/types').SalesReturn, 'id' | 'createdAt'>) => {
    const ret: import('./core/types').SalesReturn = { ...r, id: newId('RET'), createdAt: new Date().toISOString() };
    const next = [ret, ...returns];
    if (!saveReturns(next)) { notify(tr(lang, "वापसी सेव नहीं हो पाई।")); return; }
    setReturns(next);
  };

  const saveStockAdjustment = (a: import('./core/types').StockAdjustment) => {
    const next = [a, ...stockAdjustments];
    if (!saveStockAdjustments(next)) { notify(tr(lang, "स्टॉक मिलान सेव नहीं हो पाया।")); return; }
    setStockAdjustments(next);
    notify(tr(lang, "स्टॉक मिलान जोड़ दिया गया।"));
  };

  const saveExpense = (e: { amountPaise: number; date: string; note: string }) => {
    const exp: import('./core/types').Expense = { id: newId('EXP'), ...e, createdAt: new Date().toISOString() };
    const next = [exp, ...expenses];
    if (!saveExpenses(next)) { notify(tr(lang, "खर्च सेव नहीं हो पाया।")); return; }
    setExpenses(next);
    notify(tr(lang, `${formatINR(e.amountPaise)} निकासी/खर्च दर्ज।`));
  };

  const printPaymentReceipt = (pay: import('./core/types').Payment) => {
    const cust = customers.find((c) => c.id === pay.customerId);
    const ledger = cust ? computeLedger(cust, history, payments, settings, returns) : null;
    setPrintOverride(buildPaymentReceipt({
      amountPaise: pay.amountPaise, method: pay.method, dateISO: pay.date,
      customerName: cust?.name ?? pay.customerId, dueAfterPaise: ledger?.duePaise ?? 0, note: pay.note,
    }, settings, lang));
    window.setTimeout(() => { try { window.print(); } catch { /* window gone (test teardown) */ } }, 60);
  };

  const importOpening = async (file: File) => {
    try {
      const text = await file.text();
      const result = parseOpeningCsv(text, customers, suppliers, items);
      if (!result.customers.length && !result.suppliers.length && !result.stockUpdates.length) {
        notify(tr(lang, `कुछ आयात नहीं हुआ${result.skipped.length ? ` — ${result.skipped[0].reason}` : ''}`));
        return;
      }
      if (result.customers.length) {
        const merged = validateCustomers([...result.customers, ...customers]);
        if (saveCustomers(merged)) setCustomers(merged);
      }
      if (result.suppliers.length) {
        const merged = validateSuppliers([...result.suppliers, ...suppliers]);
        if (saveSuppliers(merged)) setSuppliers(merged);
      }
      if (result.stockUpdates.length) {
        const byId = new Map(result.stockUpdates.map((u) => [u.itemId, u.openingStockQty]));
        const nextItems = items.map((i) => (byId.has(i.id) ? { ...i, openingStockQty: byId.get(i.id) } : i));
        if (saveInventory(nextItems)) setItems(nextItems);
      }
      notify(tr(lang, `पुराना हिसाब आ गया: ${result.customers.length} ग्राहक, ${result.suppliers.length} सप्लायर, ${result.stockUpdates.length} सामान का शुरुआती स्टॉक।${result.skipped.length ? ` ${result.skipped.length} पंक्तियाँ छोड़ी गईं।` : ''}`));
    } catch { notify(tr(lang, "वह फ़ाइल पढ़ नहीं पाए — Bizi/Excel CSV चाहिए।")); }
  };

  const exportBills = () => {
    const bundle: LedgerBackup = { version: 1, bills: history, customers, payments, suppliers, purchases, supplierPayments, returns, stockAdjustments, expenses };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `electrical-bills-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(tr(lang, `${history.length} सेव किए बिल, ${customers.length} ग्राहक और ${payments.length} पेमेंट निर्यात हो गए।`));
  };

  const importBills = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const isBundle = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray((parsed as LedgerBackup).bills);
      const incomingBills = validateBills(isBundle ? (parsed as LedgerBackup).bills : parsed);
      if (incomingBills.length === 0) { notify(tr(lang, "उस फ़ाइल में कोई सही बिल नहीं मिला।")); return; }
      const mergedBills = validateBills([...incomingBills, ...history]);
      if (!saveHistory(mergedBills)) { notify(tr(lang, "आयात असफल — ब्राउज़र स्टोरेज भर गया है।")); return; }
      setHistory(mergedBills);
      let note = tr(lang, `बिल आयात हो गए: ${incomingBills.length} पढ़े गए, कुल ${mergedBills.length} सहेजे गए बिल।`);
      if (isBundle) {
        const bundle = parsed as LedgerBackup;
        const importedCustomers = validateCustomers(bundle.customers);
        // Backfill customer ids from imported bills when the bundle lacks a customer master.
        const nextCustomers = importedCustomers.length ? validateCustomers([...importedCustomers, ...customers]) : validateCustomers([...deriveCustomers(incomingBills), ...customers]);
        const custIds = new Set(nextCustomers.map((c) => c.id));
        const nextPayments = validatePayments(bundle.payments, custIds);
        const mergedPayments = validatePayments([...nextPayments, ...payments]);
        if (saveCustomers(nextCustomers)) setCustomers(nextCustomers);
        if (savePayments(mergedPayments)) setPayments(mergedPayments);
        if (Array.isArray(bundle.suppliers)) { const m = validateSuppliers([...bundle.suppliers, ...suppliers]); if (saveSuppliers(m)) setSuppliers(m); }
        if (Array.isArray(bundle.purchases)) { const m = validatePurchases([...bundle.purchases, ...purchases]); if (savePurchases(m)) setPurchases(m); }
        if (Array.isArray(bundle.supplierPayments)) { const m = validateSupplierPayments([...bundle.supplierPayments, ...supplierPayments]); if (saveSupplierPayments(m)) setSupplierPayments(m); }
        if (Array.isArray(bundle.returns)) { const m = validateReturns([...bundle.returns, ...returns]); if (saveReturns(m)) setReturns(m); }
        if (Array.isArray(bundle.stockAdjustments)) { const m = validateStockAdjustments([...bundle.stockAdjustments, ...stockAdjustments]); if (saveStockAdjustments(m)) setStockAdjustments(m); }
        if (Array.isArray(bundle.expenses)) { const m = validateExpenses([...bundle.expenses, ...expenses]); if (saveExpenses(m)) setExpenses(m); }
        note += tr(lang, ` ${nextCustomers.length} ग्राहक, ${mergedPayments.length} पेमेंट।`);
      }
      notify(note);
    } catch { notify(tr(lang, "वह फ़ाइल पढ़ नहीं पाए — बिलों का JSON निर्यात चाहिए।")); }
  };

  const addVoiceLines = (lines: ConfirmedVoiceLine[], parties: ConfirmedParties) => {
    const ref = parties.referenceBillNumber;
    // पक्का entry by voice: link via the stated कच्चा number; spoken quantities are FOUND quantities.
    if (ref) {
      const kaccha = findSourceBillByNumber(history, ref);
      const onKaccha = new Set(kaccha?.lines.map((l) => l.itemId) ?? []);
      const overrides = lines.filter(({ item }) => onKaccha.has(item.id)).map(({ item, qty, ratePaise, rateSpoken }) => ({ itemId: item.id, qty, ratePaise: rateSpoken ? ratePaise : undefined }));
      const started = startPakkaBill(ref, overrides, lines.filter(({ item }) => !onKaccha.has(item.id)));
      if (started && (parties.customerName.trim() || parties.customerPhone.trim())) {
        setBill((b) => ({
          ...b,
          customerName: parties.customerName.trim() || b.customerName,
          customerPhone: parties.customerPhone.trim() || b.customerPhone,
        }));
      }
      return;
    }
    // Already building a पक्का draft: spoken quantities are found quantities for its lines.
    if (isPakkaDraft) {
      const onBill = new Set(bill.lines.map((l) => l.itemId));
      setBill((b) => {
        let next = applyFoundQuantities(b, lines.filter(({ item }) => onBill.has(item.id)).map(({ item, qty }) => ({ itemId: item.id, qty })));
        // Only a price actually spoken/edited here replaces the line's existing rate.
        for (const { item, ratePaise, rateSpoken } of lines) {
          if (!rateSpoken || !ratePaise) continue;
          const idx = next.lines.findIndex((l) => l.itemId === item.id);
          if (idx >= 0) next = setRate(next, idx, ratePaise);
        }
        for (const { item, qty, ratePaise } of lines) {
          if (onBill.has(item.id) || qty <= 0) continue;
          const idx = next.lines.findIndex((l) => l.itemId === item.id && l.ratePaise === ratePaise);
          next = idx >= 0 ? setQty(next, idx, next.lines[idx].qty + qty) : setQty(addItem(next, item, ratePaise), next.lines.length - 1, qty);
        }
        return {
          ...next,
          customerName: parties.customerName.trim() ? parties.customerName.trim() : next.customerName,
          customerPhone: parties.customerPhone.trim() ? parties.customerPhone.trim() : next.customerPhone,
        };
      });
      notify(tr(lang, "आवाज़ से मिला हुआ सामान पक्का बिल में लगाया गया। मात्रा जाँचकर प्रिंट करें।"));
      return;
    }
    setBill((b) => {
      let next: Bill = {
        ...b,
        customerName: parties.customerName.trim() ? parties.customerName.trim() : b.customerName,
        customerPhone: parties.customerPhone.trim() ? parties.customerPhone.trim() : b.customerPhone,
      };
      for (const { item, qty, ratePaise } of lines) {
        const q = Math.max(1, Math.floor(qty) || 1);
        const idx = next.lines.findIndex((l) => l.itemId === item.id && l.ratePaise === ratePaise);
        if (idx >= 0) next = setQty(next, idx, next.lines[idx].qty + q);
        else {
          next = addItem(next, item, ratePaise);
          next = setQty(next, next.lines.length - 1, q);
        }
      }
      return next;
    });
    notify(tr(lang, `आवाज़ से ${lines.length} सामान जोड़ा गया। मात्रा जाँचकर प्रिंट करें।`));
  };

  const importRaw = (raw: unknown): number => {
    const v = validateInventory(raw);
    if (v.length) setItems(v);
    return v.length;
  };

  return (
    <>
      <div className="app-screen">
        <header className="topbar">
          <div className="topbar-row topbar-main">
            <div className="topbar-title">
              <strong>{settings.shopName}</strong>
              <span className="topbar-bill">
                {isPakkaDraft ? tr(lang, "पक्का बिल") : tr(lang, "कच्चा बिल")} #{settings.billPrefix}{bill.number}
              </span>
            </div>
            <LanguageSwitcher />
            <span className="topbar-total">{tr(lang, "कुल:")}{formatINR(totals.totalPaise)}</span>
          </div>
          <div className="topbar-row topbar-actions">
            <nav className="tabs" aria-label={tr(lang, "दृश्य")}>
              {(['bill', 'khata', 'inventory', 'settings', 'bills'] as View[]).map((v) => (
                <button key={v} type="button" className={view === v ? 'tab active' : 'tab'} onClick={() => setView(v)}>
                  {{ bill: tr(lang, "बिल"), khata: tr(lang, "खाता (उधारी)"), inventory: tr(lang, "सामान सूची"), settings: tr(lang, "सेटिंग"), bills: tr(lang, "सहेजे गए बिल") }[v]}
                </button>
              ))}
            </nav>
            <div className="topbar-bill-actions">
              <button type="button" onClick={handleSave} disabled={bill.lines.length === 0}>
                {isPakkaDraft ? tr(lang, "💾 पक्का बिल सेव करें") : tr(lang, "💾 कच्चा बिल सेव करें")}
              </button>
              <button type="button" className="primary print-btn" onClick={handlePrint} disabled={bill.lines.length === 0}>
                {isPakkaDraft ? tr(lang, "🖨 पक्का बिल प्रिंट करें") : tr(lang, "🖨 गोदाम पर्ची प्रिंट करें")}
              </button>
            </div>
          </div>
        </header>

        {toast && <div className="toast" role="status">{toast}</div>}

        {view === 'bill' && (
          <main className="layout">
            <section className="catalog">
              <div className="dashboard-cards" role="group" aria-label={tr(lang, "आज का सारांश")}>
                <button type="button" className="dash-card" onClick={() => { if (settings.chatEnabled !== false) setChatOpen(true); }}>
                  <span>{tr(lang, "आज की बिक्री")}</span><strong>{formatINR(dash.salesTodayPaise)}</strong>
                </button>
                <button type="button" className="dash-card" onClick={() => setView('khata')}>
                  <span>{tr(lang, "आज वसूली")}</span><strong>{formatINR(dash.collectionsTodayPaise)}</strong>
                </button>
                <button type="button" className="dash-card" onClick={() => setView('khata')}>
                  <span>{tr(lang, "कुल बाकी उधारी")}</span><strong>{formatINR(dash.totalOutstandingPaise)}</strong>
                </button>
                <button type="button" className="dash-card" onClick={() => { if (settings.chatEnabled !== false) setChatOpen(true); }}>
                  <span>{tr(lang, "इस महीने की बिक्री")}</span><strong>{formatINR(dash.salesThisMonthPaise)}</strong>
                </button>
              </div>
              <div className="tools card">
                {settings.voiceEnabled && (
                  <>
                    <div className="tool-block">
                      <h3>{tr(lang, "🎙 आवाज़ से सामान जोड़ें")}</h3>
                      <p className="tool-hint">{tr(lang, "माइक से बोलें या वाक्य लिखें — सामान और मात्रा अपने आप मिल जाएगी; बिल में जोड़ने से पहले आप जाँचेंगे।")}</p>
                      <VoiceBar items={items} settings={settings} onParsed={setVoiceResult} notify={notify} />
                      {voiceResult && (
                        <VoiceConfirmPanel result={voiceResult} items={items} onConfirm={addVoiceLines} onClose={() => setVoiceResult(null)} kacchaItemIds={voiceKacchaItemIds} />
                      )}
                    </div>
                  </>
                )}
                <div className="tool-block pakka-block">
                  <h3>{tr(lang, "पक्का बिल बनाएँ")}</h3>
                  <p className="tool-hint">{tr(lang, "सर्वेंट के लौटने के बाद — कच्चा बिल नंबर डालें; उसी नंबर पर मिला हुआ सामान वाला पक्का बिल बनेगा, कच्चे बिल से लिंक होकर।")}</p>
                  <button type="button" onClick={() => setShowPakkaEntry((s) => !s)}>
                    {tr(lang, "पक्का बिल बनाएँ (कच्चा नंबर डालें)")}</button>
                  {showPakkaEntry && (
                    <div className="pakka-sheet">
                      <input value={pakkaNumber} inputMode="numeric"
                        onChange={(e) => setPakkaNumber(e.target.value.replace(/[^\d]/g, ''))}
                        placeholder={tr(lang, "कच्चा बिल नंबर — जैसे 1042 (या ऊपर माइक से बोलें: \"EB1042 ka pakka bill\")")}
                        aria-label={tr(lang, "कच्चा बिल नंबर")} />
                      <button type="button" className="primary" disabled={!pakkaNumber}
                        onClick={() => startPakkaBill(pakkaNumber)}>
                        {tr(lang, "खोजें → पक्का शुरू करें")}</button>
                    </div>
                  )}
                </div>
                <div className="tool-block">
                  <h3>{tr(lang, "🔍 नाम से सामान खोजें")}</h3>
                  <div className="search-row">
                    <input ref={searchRef} className="search" placeholder={tr(lang, "खोजें: \"tubelight\", \"16a switch\", \"pankha\"…")}
                      value={query} onChange={(e) => setQuery(e.target.value)} aria-label={tr(lang, "सामान खोजें")} />
                    <select value={brand} onChange={(e) => setBrand(e.target.value)} aria-label={tr(lang, "ब्रांड छाँटें")}>
                      {brands.map((b) => <option key={b} value={b}>{b === 'All' ? tr(lang, "सभी ब्रांड") : b}</option>)}
                    </select>
                  </div>
                  <div className="chips" role="group" aria-label={tr(lang, "श्रेणियाँ")}>
                    {cats.map((c) => (
                      <button key={c} type="button" className={category === c ? 'chip active' : 'chip'} onClick={() => setCategory(c)}>{c === 'All' ? tr(lang, "सभी") : c}</button>
                    ))}
                  </div>
                </div>
              </div>
              {!loaded ? <p>{tr(lang, "सामान लोड हो रहा है…")}</p> : results.length === 0 ? (
                <p className="empty">{tr(lang, "कोई सामान नहीं मिला। दूसरा नाम लिखें, या सामान सूची में जोड़ें।")}</p>
              ) : (
                <ul className="items">
                  {results.map((item) => (
                    <li key={item.id} className="item-card">
                      <div className="item-info">
                        <strong>{item.brand} {item.name}</strong>
                        <span>{item.category}{item.model ? ` · ${item.model}` : ''}</span>
                        {typeof item.pricePaise === 'number' && item.pricePaise > 0
                          ? <span className="price">{formatINR(item.pricePaise)} / {item.unit}</span>
                          : <span className="price">{tr(lang, "दाम बोलकर/लिखकर लगाएँ")}</span>}
                      </div>
                      <button type="button" className="primary" onClick={() => setBill((b) => addItem(b, item))}>{tr(lang, "जोड़ें +")}</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <aside className="bill-panel card">
              <h2>{tr(lang, "बिल #")}{settings.billPrefix}{bill.number} · {isPakkaDraft ? tr(lang, "पक्का बिल") : tr(lang, "कच्चा बिल")}</h2>
              {isPakkaDraft && (
                <p className="pakka-link-note">
                  {(bill.sourceBillNumber ?? bill.referenceBillNumber)
                    ? tr(lang, `कच्चा बिल #${settings.billPrefix}${bill.sourceBillNumber ?? bill.referenceBillNumber} से लिंक — मिला हुआ सामान ही पक्का होगा`)
                    : tr(lang, "बिना लिंक पक्का बिल")}
                </p>
              )}
              {!isPakkaDraft && (
                <p className="empty">{tr(lang, "यह कच्चा बिल है — गोदाम पर्ची प्रिंट करके सर्वेंट को दें। पक्का बिल सर्वेंट के लौटने पर बनेगा।")}</p>
              )}
              <p className="party-seller">{tr(lang, "विक्रेता:")} <strong>{settings.sellerName?.trim() || DEFAULT_SELLER_NAME}</strong></p>
              <label className="form-field">{tr(lang, "ग्राहक का नाम")}<input value={bill.customerName ?? ''} placeholder={tr(lang, "ग्राहक का नाम (ज़रूरी नहीं — बोलकर भी लिख सकते हैं)")}
                  onChange={(e) => setBill((b) => ({ ...b, customerName: e.target.value }))} />
              </label>
              <label className="form-field">{tr(lang, "ग्राहक का फ़ोन")}<input value={bill.customerPhone ?? ''} placeholder={tr(lang, "फ़ोन नंबर (ज़रूरी नहीं)")} inputMode="tel"
                  onChange={(e) => setBill((b) => ({ ...b, customerPhone: e.target.value }))} />
              </label>
              {bill.lines.length === 0 ? (
                <p className="empty">{tr(lang, "अभी कोई सामान नहीं है। बिल शुरू करने के लिए सामान पर “जोड़ें +” दबाएँ।")}</p>
              ) : (
                <>
                  <ul className="bill-lines">
                    {bill.lines.map((l, idx) => (
                      <li key={`${l.itemId}-${idx}`} className="bill-line">
                        <div className="bill-line-head">
                          <strong>{l.brand} {l.name}</strong>
                          <button type="button" className="link-danger" onClick={() => setBill((b) => removeLine(b, idx))} aria-label={tr(lang, `${l.name} हटाएँ`)}>✕</button>
                        </div>
                        <div className="bill-line-row">
                          <label>{tr(lang, "दर ₹")}<input type="number" min={0} step="0.01" value={l.ratePaise / 100}
                              onChange={(e) => setBill((b) => setRate(b, idx, parseFloat(e.target.value || '0') * 100))} />
                          </label>
                          <QtyStepper qty={l.qty} onChange={(q) => setBill((b) => setQty(b, idx, q))} />
                          <span className="line-total">{formatINR(l.ratePaise * l.qty)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <label className="form-field">{tr(lang, "छूट ₹")}<input type="number" min={0} step="0.01" value={bill.discountPaise / 100}
                      onChange={(e) => setBill((b) => ({ ...b, discountPaise: Math.round(parseFloat(e.target.value || '0') * 100) }))} />
                  </label>
                  <div className="totals">
                    <div><span>{tr(lang, "उप-कुल")}</span><span>{formatINR(totals.subtotalPaise)}</span></div>
                    {totals.discountPaise > 0 && <div><span>{tr(lang, "छूट")}</span><span>−{formatINR(totals.discountPaise)}</span></div>}
                    <div><span>{tr(lang, "कर")}{settings.taxPercent}%{settings.taxInclusive ? tr(lang, " (सहित)") : ''}</span><span>{formatINR(totals.taxPaise)}</span></div>
                    <div className="grand"><span>{tr(lang, "कुल योग")}</span><span>{formatINR(totals.totalPaise)}</span></div>
                  </div>
                  <div className="bill-actions">
                    <button type="button" onClick={() => setShowPreview((s) => !s)}>{showPreview ? tr(lang, "प्रीव्यू छिपाएँ") : isPakkaDraft ? tr(lang, "80mm रसीद देखें") : tr(lang, "गोदाम पर्ची देखें")}</button>
                    <button type="button" className="primary" onClick={handleSave}>{isPakkaDraft ? tr(lang, "💾 पक्का बिल सेव करें") : tr(lang, "💾 कच्चा बिल सेव करें")}</button>
                    <button type="button" onClick={() => {
                      if (isPakkaDraft) {
                        const blank = emptyBill(bill.number, undefined, { sellerName: settings.sellerName, customerName: bill.customerName, customerPhone: bill.customerPhone }, 'pakka');
                        setBill({ ...blank, sourceBillId: bill.sourceBillId, sourceBillNumber: bill.sourceBillNumber, referenceBillNumber: bill.referenceBillNumber, discountPaise: bill.discountPaise });
                      } else setBill(freshBill(bill.number));
                      notify(tr(lang, "बिल साफ़ हो गया (नंबर वही रहेगा)।"));
                    }}>{tr(lang, "साफ़ करें")}</button>
                  </div>
                  {showPreview && (
                    <div className="preview-wrap"><ReceiptPreview receipt={receipt} /></div>
                  )}
                </>
              )}
            </aside>
          </main>
        )}

        {view === 'khata' && (
          <KhataView
            bills={history} payments={payments} customers={customers} settings={settings}
            entryCustomerId={khataEntryCustomerId}
            onSavePayment={(d) => addPayment(d, 'manual')}
            onEditPayment={() => notify(tr(lang, "पेमेंट बदलने के लिए पहले हटाएँ, फिर नया जोड़ें — ताकि हिसाब साफ़ रहे।"))}
            onDeletePayment={deletePayment}
            onDeleteCustomers={deleteCustomers} onDeleteSuppliers={deleteSuppliers}
            onMergeCustomers={mergeCustomers}
            suppliers={suppliers} purchases={purchases} supplierPayments={supplierPayments}
            returns={returns} stockAdjustments={stockAdjustments} expenses={expenses} items={items}
            onSavePurchase={savePurchase} onSaveSupplier={saveSupplier} onSaveSupplierPayment={saveSupplierPayment}
            onSaveReturn={saveReturn} onSaveStockAdjustment={saveStockAdjustment} onSaveExpense={saveExpense}
            onImportOpening={importOpening} onPrintPayment={printPaymentReceipt}
            notify={notify}
          />
        )}

        {view === 'inventory' && (
          <main className="page"><InventoryEditor items={items} onChange={setItems} onImportRaw={importRaw} /></main>
        )}

        {view === 'settings' && (
          <main className="page"><SettingsForm settings={settings} onChange={setSettings} /></main>
        )}

        {view === 'bills' && (
          <main className="page">
            <h2>{tr(lang, "सहेजे गए बिल")}</h2>
            <p className="empty">{tr(lang, "इस लैपटॉप पर सेव किए गए सारे बिल, नवीनतम पहले। बिल बनाते समय “बिल सेव करें” दबाएँ — प्रिंट ज़रूरी नहीं है।")}</p>
            <div className="bills-tools">
              <input className="bills-search" placeholder={tr(lang, "बिल नंबर, ग्राहक या तारीख़ से खोजें — जैसे \"1042\", \"Ramesh\", \"27-12-2026\", \"पक्का\"")}
                value={billsQuery} onChange={(e) => setBillsQuery(e.target.value)} aria-label={tr(lang, "सहेजे गए बिल खोजें")} />
              <button type="button" onClick={exportBills} disabled={history.length === 0}>{tr(lang, "सभी बिल डाउनलोड करें (JSON)")}</button>
              <button type="button" onClick={() => billsImportRef.current?.click()}>{tr(lang, "बिल आयात करें (JSON)")}</button>
              <input ref={billsImportRef} type="file" accept="application/json,.json" hidden
                onChange={(e) => { void importBills(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {history.length === 0 ? <p className="empty">{tr(lang, "अभी कोई बिल सेव नहीं है। बिल बनाकर 💾 बिल सेव करें दबाएँ।")}</p>
              : filteredBills.length === 0 ? <p className="empty">{tr(lang, "इस खोज से कोई बिल नहीं मिला।")}</p> : (
              <ul className="inv-list">
                {filteredBills.map((b) => {
                  // Saved snapshot amount (same number khata uses) — NOT a recompute
                  // with today's tax settings, which made this list disagree with Due.
                  const amountPaise = billAmountPaise(b, settings);
                  const linkedPakka = isKaccha(b) ? findPakkaFor(history, b) : null;
                  return (
                    <li key={b.id ?? `${b.number}-${b.createdAt}`}>
                      <span>
                        <strong>#{settings.billPrefix}{b.number}</strong>{' '}
                        <span className={`kind-badge ${isKaccha(b) ? 'kind-kaccha' : 'kind-pakka'}`}>
                          {isKaccha(b) ? tr(lang, "कच्चा · गोदाम पर्ची") : tr(lang, "पक्का")}
                        </span>{' '}
                        · {new Date(b.savedAt || b.createdAt).toLocaleString('en-IN')}
                        {b.customerName ? <> {tr(lang, "· ग्राहक:")}<strong>{b.customerName}</strong></> : null}
                        {' '}{tr(lang, "· विक्रेता:")} {b.sellerName || DEFAULT_SELLER_NAME} · {b.lines.length} {tr(lang, "सामान ·")}{formatINR(amountPaise)}
                        {linkedPakka && (linkedPakka.customerId || linkedPakka.customerName?.trim() || linkedPakka.customerPhone?.trim()) ? <> · <em>{tr(lang, "खाते में पक्का")} {formatINR(billAmountPaise(linkedPakka, settings))}</em></> : null}
                        {' '}· <em>{b.status === 'printed' ? tr(lang, "प्रिंट किया") : tr(lang, "सेव किया")}</em>
                        {b.id && (remainingByBillId.get(b.id) ?? 0) > 0 ? <> · <strong className="due-red">{tr(lang, "बाकी")}{formatINR(remainingByBillId.get(b.id) as number)}</strong></> : null}
                        {isKaccha(b) && b.warehouseState === 'completed' && b.pakkaBillId ? tr(lang, " · पक्का तैयार ✓") : ''}
                        {isKaccha(b) && b.warehouseState !== 'returned' && b.warehouseState !== 'completed' ? tr(lang, " · गोदाम में है") : ''}
                        {isKaccha(b) && b.warehouseState === 'returned' ? tr(lang, " · सर्वेंट लौट आया ✓") : ''}
                        {!isKaccha(b) && b.sourceBillNumber ? tr(lang, ` · कच्चा #${settings.billPrefix}${b.sourceBillNumber} से लिंक`) : ''}
                      </span>
                      <span className="bill-row-actions">
                        {isKaccha(b) && linkedPakka && (
                          <button type="button" onClick={() => setViewBill(linkedPakka)}>{tr(lang, "पक्का तैयार ✓ देखें")}</button>
                        )}
                        {isKaccha(b) && !linkedPakka && isPakkaGateOpen(b) && (
                          <button type="button" className="primary" onClick={() => startPakkaBill(b.number)}>{tr(lang, "पक्का बिल बनाएँ →")}</button>
                        )}
                        {isKaccha(b) && !linkedPakka && !isPakkaGateOpen(b) && b.warehouseState !== 'completed' && (
                          <button type="button" className="primary" onClick={() => markServantReturned(b)}>{tr(lang, "✓ सर्वेंट लौट आया")}</button>
                        )}
                        <button type="button" onClick={() => setViewBill(viewBill?.id === b.id ? null : b)}>{viewBill?.id === b.id ? tr(lang, "छिपाएँ") : tr(lang, "देखें")}</button>
                        <button type="button" onClick={() => printSavedBill(b)}>{isKaccha(b) ? tr(lang, "🖨 गोदाम पर्ची प्रिंट") : tr(lang, "🖨 प्रिंट")}</button>
                        <button type="button" onClick={() => copyToNewBill(b)}>{tr(lang, "नए बिल में कॉपी करें")}</button>
                        <button type="button" className="link-danger" onClick={() => removeSavedBill(b)}>{tr(lang, "हटाएँ")}</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {viewBill && (
              <section className="card bills-preview" aria-label={tr(lang, `सेव किया बिल ${settings.billPrefix}${viewBill.number}`)}>
                <div className="bill-line-head">
                  <h3>{tr(lang, "बिल #")}{settings.billPrefix}{viewBill.number} {tr(lang, "— जैसा सेव हुआ था")}</h3>
                  <button type="button" onClick={() => setViewBill(null)} aria-label={tr(lang, "बिल प्रीव्यू बंद करें")}>✕</button>
                </div>
                <ReceiptPreview receipt={buildDocument(viewBill, settings, lang)} />
                <div className="bill-actions">
                  <button type="button" className="primary" onClick={() => printSavedBill(viewBill)}>{isKaccha(viewBill) ? tr(lang, "🖨 यह गोदाम पर्ची प्रिंट करें") : tr(lang, "🖨 यह बिल प्रिंट करें")}</button>
                  {isKaccha(viewBill) && (
                    findPakkaFor(history, viewBill)
                      ? <button type="button" onClick={() => setViewBill(findPakkaFor(history, viewBill))}>{tr(lang, "पक्का तैयार ✓ देखें")}</button>
                      : isPakkaGateOpen(viewBill)
                        ? <button type="button" className="primary" onClick={() => startPakkaBill(viewBill.number)}>{tr(lang, "पक्का बिल बनाएँ →")}</button>
                        : <button type="button" className="primary" onClick={() => markServantReturned(viewBill)}>{tr(lang, "✓ सर्वेंट लौट आया")}</button>
                  )}
                  <button type="button" onClick={() => copyToNewBill(viewBill)}>{tr(lang, "नए बिल में कॉपी करें")}</button>
                </div>
              </section>
            )}
          </main>
        )}
      </div>

      {settings.chatEnabled !== false && (
        <button type="button" className="chat-fab primary" onClick={() => setChatOpen(true)} aria-label={tr(lang, "दुकान AI सहायक खोलें")}>{tr(lang, "🤖 AI से पूछें")}</button>
      )}
      {chatOpen && settings.chatEnabled !== false && (
        <ChatPanel
          bills={history} payments={payments} customers={customers} items={items} settings={settings}
          suppliers={suppliers} purchases={purchases} supplierPayments={supplierPayments}
          returns={returns} stockAdjustments={stockAdjustments} expenses={expenses}
          onClose={() => setChatOpen(false)}
          onViewBills={(nums) => {
            setChatOpen(false);
            setView('bills');
            const first = history.find((b) => nums.includes(b.number));
            if (first) setViewBill(first);
          }}
          onPaymentConfirmed={(p) => addPayment({ customerId: p.customerId, amountPaise: p.amountPaise, method: p.method, date: p.date ?? new Date().toISOString(), note: '' }, 'voice')}
          onTakePayment={(cid) => { setChatOpen(false); setKhataEntryCustomerId(cid ?? null); setView('khata'); }}
          notify={notify}
        />
      )}

      {/* Print-only 80mm receipt */}
      <div className="print-area" aria-hidden="true"><ReceiptPreview receipt={printReceipt} /></div>
    </>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AppInner />
    </LanguageProvider>
  );
}
