import { tr, useLang } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import { computeLedger, computeSupplierLedger, oldestDueISO } from '../core/ledger';
import { computeStock } from '../core/stock';
import { formatINR } from '../core/money';
import { mergeCustomers, suggestCustomers } from '../core/customers';
import type { Bill, Customer, Expense, Item, Payment, Purchase, SalesReturn, Settings, StockAdjustment, Supplier, SupplierPayment } from '../core/types';
import PaymentEntry, { type PaymentDraft } from './PaymentEntry';
import PurchaseEntry, { SupplierPaymentEntry } from './PurchaseEntry';
import SalesReturnEntry from './SalesReturnEntry';
import BiziReports from './BiziReports';

interface Props {
  /** Customer to pre-open payment entry for (e.g. from the chatbot's "पेमेंट लें"). */
  entryCustomerId?: string | null;
  bills: Bill[];
  payments: Payment[];
  customers: Customer[];
  settings: Settings;
  onSavePayment: (draft: PaymentDraft) => void;
  onEditPayment: (payment: Payment) => void;
  onDeletePayment: (id: string) => void;
  /** Delete empty (no-entry, ₹0) customer masters. Optional for older callers/tests. */
  onDeleteCustomers?: (ids: string[]) => void;
  onDeleteSuppliers?: (ids: string[]) => void;
  onMergeCustomers: (primaryId: string, duplicateId: string) => void;
  notify: (msg: string) => void;
  // Bizi addendum (optional so older callers/tests keep working)
  suppliers?: Supplier[];
  purchases?: Purchase[];
  supplierPayments?: SupplierPayment[];
  returns?: SalesReturn[];
  stockAdjustments?: StockAdjustment[];
  expenses?: Expense[];
  items?: Item[];
  onSavePurchase?: (p: Purchase) => void;
  onSaveSupplier?: (s: Supplier) => Supplier;
  onSaveSupplierPayment?: (p: SupplierPayment) => void;
  onSaveReturn?: (r: Omit<SalesReturn, 'id' | 'createdAt'>) => void;
  onSaveStockAdjustment?: (a: StockAdjustment) => void;
  onSaveExpense?: (e: { amountPaise: number; date: string; note: string }) => void;
  onImportOpening?: (file: File) => void;
  onPrintPayment?: (payment: Payment) => void;
}

export default function KhataView({ entryCustomerId, bills, payments, customers, settings, onSavePayment, onDeletePayment, onDeleteCustomers, onDeleteSuppliers, onMergeCustomers, notify, suppliers = [], purchases = [], supplierPayments = [], returns = [], stockAdjustments = [], expenses = [], items = [], onSavePurchase, onSaveSupplier, onSaveSupplierPayment, onSaveReturn, onSaveStockAdjustment, onSaveExpense, onImportOpening, onPrintPayment }: Props) {
  const { lang } = useLang();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [entryFor, setEntryFor] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (entryCustomerId) { setEntryFor(entryCustomerId); setSelectedId(entryCustomerId); }
  }, [entryCustomerId]);
  const [showEntry, setShowEntry] = useState(false);
  const [side, setSide] = useState<'customer' | 'supplier' | 'stock' | 'reports'>('customer');
  const [showPurchase, setShowPurchase] = useState(false);
  const [showSupplierPay, setShowSupplierPay] = useState(false);
  const [showReturn, setShowReturn] = useState(false);
  const [adjItemId, setAdjItemId] = useState('');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [query, setQuery] = useState('');
  const [stockHistoryItemId, setStockHistoryItemId] = useState<string | null>(null);

  const ledgers = useMemo(
    () => customers.map((c) => computeLedger(c, bills, payments, settings, returns, lang)),
    [customers, bills, payments, settings, returns, lang],
  );
  const supplierLedgers = useMemo(
    () => suppliers.map((s) => computeSupplierLedger(s, purchases, supplierPayments, lang)).sort((a, b) => b.duePaise - a.duePaise),
    [suppliers, purchases, supplierPayments, lang],
  );
  const stockMap = useMemo(
    () => computeStock(items, { bills, purchases, returns, adjustments: stockAdjustments }),
    [items, bills, purchases, returns, stockAdjustments],
  );
  const lowStock = [...stockMap.values()].filter((s) => s.low).sort((a, b) => a.qty - b.qty);
  const trackedStock = [...stockMap.values()].filter((s) => s.tracked).sort((a, b) => a.qty - b.qty);
  const dueByCustomerId = useMemo(() => Object.fromEntries(ledgers.map((l) => [l.customer.id, l.duePaise])), [ledgers]);
  // Ghost masters (ledger all-zero — no bill/payment/return/opening of any
  // value, e.g. left behind by a deleted bill) must not clutter the khata or
  // show as ₹0/₹0. Amount-based, not entry-count: a ₹0 bill still creates a
  // ledger entry. Settled customers have real totals, so they show as "साफ़ ✓".
  const isGhostLedger = (l: (typeof ledgers)[number]) => l.totalBoughtPaise === 0 && l.totalPaidPaise === 0;
  const activeLedgers = ledgers.filter((l) => !isGhostLedger(l));
  const ghostIds = ledgers.filter(isGhostLedger).map((l) => l.customer.id);
  const ghostSupplierIds = supplierLedgers.filter((l) => l.totalBoughtPaise === 0 && l.totalPaidPaise === 0).map((l) => l.supplier.id);
  const queryDigits = query.replace(/\D/g, '');
  const visible = activeLedgers
    .filter((l) => !query.trim() || l.customer.name.toLowerCase().includes(query.trim().toLowerCase()) || l.customer.aliases.some((a) => a.toLowerCase().includes(query.trim().toLowerCase())) || (queryDigits.length >= 3 && l.customer.phone.replace(/\D/g, '').includes(queryDigits)))
    .sort((a, b) => (b.duePaise - a.duePaise) || a.customer.name.localeCompare(b.customer.name));
  const selected = ledgers.find((l) => l.customer.id === selectedId) ?? null;
  const totalDue = ledgers.reduce((s, l) => s + l.duePaise, 0);

  const dueClass = (l: (typeof ledgers)[number]) => {
    if (l.duePaise <= 0) return 'khata-settled';
    const oldest = oldestDueISO(l);
    if (oldest && Date.parse(oldest) < Date.now() - settings.overdueDays * 86400000) return 'khata-overdue';
    return 'khata-due';
  };

  // Possible duplicates: pairs the fuzzy suggester links together.
  const duplicatePairs = useMemo(() => {
    const pairs: Array<[Customer, Customer]> = [];
    for (const c of customers) {
      for (const s of suggestCustomers(customers.filter((x) => x.id !== c.id), c.name, c.phone)) {
        if (c.id < s.id) pairs.push([c, s]);
      }
    }
    return pairs.slice(0, 5);
  }, [customers]);

  return (
    <main className="page">
      <h2>{tr(lang, "खाता — उधारी")}</h2>
      <p className="empty">{tr(lang, "कौन ग्राहक कितना बाकी है, किसने कितना जमा किया — सब यहाँ। ग्राहक पर दबाएँ तो पूरा हिसाब खुलता है। सप्लायर (देना), स्टॉक और रोज़मेल नीचे वाले बटन से खुलते हैं।")}</p>
      <div className="chips" role="group" aria-label={tr(lang, "खाता पक्ष")}>
        {([['customer', tr(lang, "ग्राहक खाता (लेना)")], ['supplier', tr(lang, "सप्लायर खाता (देना)")], ['stock', tr(lang, "स्टॉक")], ['reports', tr(lang, "रोज़मेल व रिपोर्ट")]] as Array<[typeof side, string]>).map(([k, label]) => (
          <button key={k} type="button" className={side === k ? 'chip active' : 'chip'} onClick={() => setSide(k)}>{label}</button>
        ))}
      </div>
      <div className="dashboard-cards" role="group" aria-label={tr(lang, "खाता सारांश")}>
        <div className="dash-card"><span>{tr(lang, "कुल बाकी उधारी")}</span><strong>{formatINR(totalDue)}</strong></div>
        <div className="dash-card"><span>{tr(lang, "ग्राहक जिनपर बाकी है")}</span><strong>{ledgers.filter((l) => l.duePaise > 0).length}</strong></div>
        <div className="dash-card"><span>{tr(lang, "कुल ग्राहक")}</span><strong>{activeLedgers.length}</strong></div>
      </div>
      <div className="bills-tools">
        <input className="bills-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr(lang, "ग्राहक खोजें — नाम या फ़ोन")} aria-label={tr(lang, "ग्राहक खोजें")} />
        <button type="button" className="primary" onClick={() => setShowEntry((s) => !s)}>{tr(lang, "पेमेंट जोड़ें")}</button>
      </div>
      {onDeleteCustomers && ghostIds.length > 0 && (
        <p className="empty">
          {tr(lang, `खाते में ${ghostIds.length} खाली ग्राहक (₹0, कोई हिसाब नहीं) छिपे हैं।`)}{' '}
          <button type="button" className="link-danger"
            onClick={() => {
              if (window.confirm(tr(lang, `सभी ${ghostIds.length} खाली ग्राहक हटाएँ? इनका कोई बिल/पेमेंट/वापसी नहीं है। कच्चे बिलों पर लगा इनका ग्राहक-लिंक भी हटेगा। यह वापस नहीं आएगा।`))) {
                onDeleteCustomers(ghostIds);
                notify(tr(lang, `${ghostIds.length} खाली ग्राहक हटा दिए गए।`));
              }
            }}>{tr(lang, "खाली ग्राहक हटाएँ")}</button>
        </p>
      )}
      {showEntry && (
        <PaymentEntry customers={customers} bills={bills} dueByCustomerId={dueByCustomerId} settings={settings} initial={entryFor ? { customerId: entryFor } : undefined} notify={notify}
          onSave={(d) => { onSavePayment(d); setShowEntry(false); }}
          onClose={() => setShowEntry(false)} />
      )}
      {duplicatePairs.length > 0 && (
        <section className="card" aria-label={tr(lang, "मिलते-जुलते नाम")}>
          <h3>{tr(lang, "मिलते-जुलते नाम — एक ही ग्राहक हो सकते हैं?")}</h3>
          <ul className="inv-list">
            {duplicatePairs.map(([a, b]) => (
              <li key={`${a.id}-${b.id}`}>
                <span><strong>{a.name}</strong> {tr(lang, "और")}<strong>{b.name}</strong> ({[a.phone, b.phone].filter(Boolean).join(' · ') || tr(lang, "फ़ोन नहीं")})</span>
                <span className="bill-row-actions">
                  <button type="button" onClick={() => { onMergeCustomers(a.id, b.id); notify(tr(lang, `${b.name} को ${a.name} में मिला दिया गया।`)); }}>{tr(lang, "एक ही हैं — मिलाएँ")}</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {visible.length === 0 ? (
        <p className="empty">{tr(lang, "अभी कोई ग्राहक नहीं मिला। बिल बनाते समय ग्राहक का नाम डालें — ग्राहक अपने आप यहाँ आ जाएगा।")}</p>
      ) : (
        <ul className="inv-list">
          {visible.map((l) => (
            <li key={l.customer.id} className={dueClass(l)}>
              <button type="button" className="khata-row-main" onClick={() => setSelectedId(selectedId === l.customer.id ? null : l.customer.id)}>
                <strong>{l.customer.name}</strong>
                {l.customer.phone ? <span> · {l.customer.phone}</span> : null}
                <span> {tr(lang, "· खरीदा")}{formatINR(l.totalBoughtPaise)} {tr(lang, "· जमा")}{formatINR(l.totalPaidPaise)} · </span>
                {l.duePaise > 0 ? <strong className="due-red">{tr(lang, "बाकी")}{formatINR(l.duePaise)}</strong>
                  : l.advancePaise > 0 ? <strong className="due-green">{tr(lang, "एडवांस")}{formatINR(l.advancePaise)}</strong>
                  : <strong className="due-green">{tr(lang, "साफ़ ✓")}</strong>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <section className="card khata-statement" aria-label={tr(lang, `${selected.customer.name} का हिसाब`)}>
          <div className="voice-confirm-head">
            <h3>{selected.customer.name} {tr(lang, "— हिसाब")}</h3>
            <button type="button" onClick={() => setSelectedId(null)} aria-label={tr(lang, "हिसाब बंद करें")}>✕</button>
          </div>
          <p>
            {tr(lang, "कुल खरीदा")}<strong>{formatINR(selected.totalBoughtPaise)}</strong> {tr(lang, "· कुल जमा")}<strong>{formatINR(selected.totalPaidPaise)}</strong> ·{' '}
            {selected.duePaise > 0 ? <strong className="due-red">{tr(lang, "बाकी")}{formatINR(selected.duePaise)}</strong> : <strong className="due-green">{tr(lang, "कोई बाकी नहीं")}</strong>}
          </p>
          <button type="button" className="primary" onClick={() => { setEntryFor(selected.customer.id); setShowEntry(true); }}>{tr(lang, "इस ग्राहक से पेमेंट लें")}</button>{' '}
          {onDeleteCustomers && isGhostLedger(selected) && (
            <button type="button" className="link-danger"
              onClick={() => {
                if (window.confirm(tr(lang, `खाली ग्राहक "${selected.customer.name}" हटाएँ? इसका कोई हिसाब (बिल/पेमेंट/वापसी) नहीं है। यह वापस नहीं आएगा।`))) {
                  onDeleteCustomers([selected.customer.id]);
                  setSelectedId(null);
                  notify(tr(lang, `ग्राहक "${selected.customer.name}" हटा दिया गया।`));
                }
              }}>{tr(lang, "यह खाली ग्राहक हटाएँ")}</button>
          )}
          {onSaveReturn && <button type="button" onClick={() => setShowReturn((s) => !s)}>{tr(lang, "सामान वापसी डालें")}</button>}
          {showReturn && onSaveReturn && (
            <SalesReturnEntry customer={selected.customer} customerBills={selected.bills} items={items}
              onSave={(r) => { onSaveReturn(r); setShowReturn(false); notify(tr(lang, `वापसी दर्ज — ${formatINR(r.amountPaise)} खाते में जमा, स्टॉक वापस जुड़ा।`)); }}
              onClose={() => setShowReturn(false)} notify={notify} />
          )}
          {selected.entries.length === 0 ? <p className="empty">{tr(lang, "अभी कोई हिसाब नहीं है।")}</p> : (
            <table className="statement-table">
              <thead><tr><th>{tr(lang, "तारीख़")}</th><th>{tr(lang, "ब्यौरा")}</th><th>{tr(lang, "रकम")}</th><th>{tr(lang, "बाकी")}</th><th></th></tr></thead>
              <tbody>
                {selected.entries.map((e, i) => (
                  <tr key={`${e.dateISO}-${i}`} className={e.kind === 'payment' ? 'pay-row' : ''}>
                    <td>{new Date(e.dateISO).toLocaleDateString('en-IN')}</td>
                    <td>{e.label}</td>
                    <td>{e.amountPaise >= 0 ? formatINR(e.amountPaise) : `−${formatINR(-e.amountPaise)}`}</td>
                    <td>{formatINR(e.balanceAfterPaise)}</td>
                    <td>
                      {e.kind === 'payment' && e.paymentId && onPrintPayment && (
                        <button type="button" className="link-danger" onClick={() => onPrintPayment(payments.find((x) => x.id === e.paymentId) as Payment)} aria-label={tr(lang, "पेमेंट रसीद प्रिंट करें")}>{tr(lang, "रसीद")}</button>
                      )}{' '}
                      {e.kind === 'payment' && e.paymentId && (
                        <button type="button" className="link-danger"
                          onClick={() => { if (window.confirm(tr(lang, "यह पेमेंट हटाएँ? खाते का बाकी बदल जाएगा।"))) onDeletePayment(e.paymentId as string); }}
                          aria-label={tr(lang, "पेमेंट हटाएँ")}>{tr(lang, "हटाएँ")}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {side === 'supplier' && (
        <section aria-label={tr(lang, "सप्लायर खाता")}>
          <h2>{tr(lang, "सप्लायर खाता — देना बाकी")}</h2>
          <div className="bill-actions">
            {onSavePurchase && onSaveSupplier && <button type="button" className="primary" onClick={() => setShowPurchase((s) => !s)}>{tr(lang, "खरीद दर्ज करें")}</button>}
            {onSaveSupplierPayment && <button type="button" onClick={() => setShowSupplierPay((s) => !s)}>{tr(lang, "सप्लायर को पेमेंट करें")}</button>}
            {onDeleteSuppliers && ghostSupplierIds.length > 0 && (
              <button type="button" className="link-danger"
                onClick={() => {
                  if (window.confirm(tr(lang, `सभी ${ghostSupplierIds.length} खाली सप्लायर (₹0, कोई हिसाब नहीं) हटाएँ? यह वापस नहीं आएगा।`))) {
                    onDeleteSuppliers(ghostSupplierIds);
                    notify(tr(lang, `${ghostSupplierIds.length} खाली सप्लायर हटा दिए गए।`));
                  }
                }}>{tr(lang, "खाली सप्लायर हटाएँ")}</button>
            )}
          </div>
          {showPurchase && onSavePurchase && onSaveSupplier && (
            <PurchaseEntry suppliers={suppliers} items={items} onSavePurchase={onSavePurchase} onSaveSupplier={onSaveSupplier} onClose={() => setShowPurchase(false)} notify={notify} />
          )}
          {showSupplierPay && onSaveSupplierPayment && (
            <SupplierPaymentEntry suppliers={suppliers} dueBySupplierId={Object.fromEntries(supplierLedgers.map((l) => [l.supplier.id, l.duePaise]))}
              onSave={(p) => { onSaveSupplierPayment(p); setShowSupplierPay(false); }} onClose={() => setShowSupplierPay(false)} notify={notify} />
          )}
          {supplierLedgers.filter((l) => l.totalBoughtPaise > 0 || l.totalPaidPaise > 0).length === 0 ? (
            <p className="empty">{tr(lang, "अभी कोई सप्लायर नहीं। खरीद दर्ज करते ही सप्लायर यहाँ आएगा।")}</p>
          ) : (
            <ul className="inv-list">
              {supplierLedgers.filter((l) => l.totalBoughtPaise > 0 || l.totalPaidPaise > 0).map((l) => (
                <li key={l.supplier.id} className={l.duePaise > 0 ? 'khata-due' : 'khata-settled'}>
                  <span>
                    <strong>{l.supplier.name}</strong>{l.supplier.phone ? ` · ${l.supplier.phone}` : ''} {tr(lang, "· खरीदा")}{formatINR(l.totalBoughtPaise)} {tr(lang, "· दिया")}{formatINR(l.totalPaidPaise)} ·{' '}
                    {l.duePaise > 0 ? <strong className="due-red">{tr(lang, "देना बाकी")}{formatINR(l.duePaise)}</strong> : <strong className="due-green">{tr(lang, "साफ़ ✓")}</strong>}
                    {l.purchases.length ? <span> {tr(lang, "· आखिरी खरीद")}{new Date(l.purchases[l.purchases.length - 1].date).toLocaleDateString('en-IN')}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {purchases.length > 0 && (
            <section className="card" aria-label={tr(lang, "हाल की खरीद")}>
              <h3>{tr(lang, "हाल की खरीद")}</h3>
              <ul className="inv-list">
                {[...purchases].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10).map((p) => (
                  <li key={p.id}><span>{new Date(p.date).toLocaleDateString('en-IN')} · <strong>{p.supplierName ?? suppliers.find((s) => s.id === p.supplierId)?.name ?? ''}</strong>{p.billRef ? ` (${p.billRef})` : ''} · {p.lines.length} {tr(lang, "सामान ·")}{formatINR(p.totalPaise)}</span></li>
                ))}
              </ul>
            </section>
          )}
        </section>
      )}

      {side === 'stock' && (
        <section aria-label={tr(lang, "स्टॉक")}>
          <h2>{tr(lang, "स्टॉक (गोदाम)")}</h2>
          {trackedStock.length > 0 && (
            <p className="tool-hint">
              {tr(lang, `${trackedStock.length} सामान track हो रहे हैं · ${trackedStock.filter((s) => s.qty <= 0).length} खत्म · ${lowStock.length} कम स्टॉक · ${trackedStock.filter((s) => s.qty < 0).length} रिकॉर्ड में कमी`)}
              <br />{tr(lang, "सामान पर दबाएँ तो उसकी खरीद-बिक्री का पूरा हिसाब खुलेगा।")}
            </p>
          )}
          {trackedStock.some((s) => s.qty < 0) && (
            <p className="empty due-red">{tr(lang, "− का मतलब है: बेचा ज़्यादा, खरीदा कम दर्ज हुआ है। खरीद जोड़ें, या नीचे “स्टॉक मिलान” से गिनती करके सही करें — तब तक ये − वाला सामान लाल दिखेगा।")}</p>
          )}
          {trackedStock.length === 0 ? (
            <p className="empty">{tr(lang, "स्टॉक ट्रैक नहीं हो रहा — सामान सूची में किसी सामान का \"शुरुआती स्टॉक\" भरें, या खरीद दर्ज करें। बिक्री अपने आप स्टॉक से घटेगी (पक्का बिल पर), कच्चा पर्ची से नहीं।")}</p>
          ) : (
            <ul className="inv-list">
              {trackedStock.map((s) => (
                <li key={s.item.id} className={s.low ? 'khata-overdue' : ''}>
                  <button type="button" className="khata-row-main" aria-expanded={stockHistoryItemId === s.item.id}
                    onClick={() => setStockHistoryItemId(stockHistoryItemId === s.item.id ? null : s.item.id)}>
                    <strong>{s.item.brand} {s.item.name}</strong> {s.item.model ? `· ${s.item.model}` : ''}{' '}
                    <span className={s.qty < 0 ? 'stock-badge bad' : s.qty === 0 ? 'stock-badge out' : s.low ? 'stock-badge low' : 'stock-badge ok'}>
                      {s.qty < 0 ? tr(lang, "⚠ खरीद कम दर्ज है") : s.qty === 0 ? tr(lang, "खत्म हो गया") : s.low ? tr(lang, "कम स्टॉक") : tr(lang, "स्टॉक में है")}
                    </span>{' '}
                    <strong className={s.low || s.qty <= 0 ? 'due-red' : ''}>{s.qty} {s.item.unit}{s.qty < 0 ? '' : ` ${tr(lang, "बाकी")}`}</strong>
                  </button>
                  {stockHistoryItemId === s.item.id && (
                    <table className="statement-table" aria-label={tr(lang, "स्टॉक इतिहास")}>
                      <thead><tr><th>{tr(lang, "तारीख़")}</th><th>{tr(lang, "ब्यौरा")}</th><th>{tr(lang, "मात्रा")}</th><th>{tr(lang, "बाकी")}</th></tr></thead>
                      <tbody>
                        {typeof s.item.openingStockQty === 'number' && (
                          <tr><td>—</td><td>{tr(lang, "शुरुआती स्टॉक")}</td><td>{`+${s.item.openingStockQty} ${s.item.unit}`}</td><td>{s.item.openingStockQty}</td></tr>
                        )}
                        {s.movements.map((mv, i) => (
                          <tr key={`${mv.dateISO}-${i}`}>
                            <td>{new Date(mv.dateISO).toLocaleDateString('en-IN')}</td>
                            <td>{tr(lang, mv.label)}</td>
                            <td>{mv.qtyDelta > 0 ? `+${mv.qtyDelta}` : mv.qtyDelta} {s.item.unit}</td>
                            <td>{mv.balanceAfter}</td>
                          </tr>
                        ))}
                        {typeof s.item.openingStockQty !== 'number' && s.movements.length === 0 && (
                          <tr><td colSpan={4}>{tr(lang, "अभी कोई हिसाब नहीं है।")}</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </li>
              ))}
            </ul>
          )}
          {onSaveStockAdjustment && items.length > 0 && (
            <form className="card payment-entry" onSubmit={(e) => { e.preventDefault(); const d = Math.floor(parseFloat(adjDelta || '0')); if (!adjItemId || !d) { notify(tr(lang, "सामान चुनें और मात्रा डालें (घटाने के लिए ऋणात्मक, जैसे -2)।")); return; } onSaveStockAdjustment({ id: `ADJ-${Date.now()}`, itemId: adjItemId, qtyDelta: d, date: new Date().toISOString(), note: adjNote.trim() || undefined, createdAt: new Date().toISOString() }); setAdjDelta(''); setAdjNote(''); }}>
              <h3>{tr(lang, "स्टॉक मिलान करें (गिनती के बाद)")}</h3>
              <div className="payment-row">
                <label className="form-field">{tr(lang, "सामान")}<select value={adjItemId} onChange={(e) => setAdjItemId(e.target.value)} aria-label={tr(lang, "स्टॉक मिलान सामान")}>
                    <option value="">{tr(lang, "— चुनें —")}</option>
                    {items.filter((i) => i.active).map((i) => <option key={i.id} value={i.id}>{i.brand} {i.name}</option>)}
                  </select>
                </label>
                <label className="form-field">{tr(lang, "फर्क (+ जोड़ें / − घटाएँ)")}<input type="number" step={1} value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} placeholder={tr(lang, "-2 या 5")} aria-label={tr(lang, "स्टॉक फर्क")} /></label>
                <label className="form-field">{tr(lang, "कारण")}<input value={adjNote} onChange={(e) => setAdjNote(e.target.value)} placeholder={tr(lang, "जैसे: गिनती, टूटा हुआ")} /></label>
              </div>
              <button type="submit" className="primary">{tr(lang, "स्टॉक मिलान जोड़ें")}</button>
            </form>
          )}
        </section>
      )}

      {side === 'reports' && onSaveExpense && onImportOpening && (
        <BiziReports
          bills={bills} payments={payments} supplierPayments={supplierPayments} purchases={purchases}
          returns={returns} expenses={expenses} customers={customers} suppliers={suppliers} settings={settings}
          onSaveExpense={onSaveExpense} onImportOpening={onImportOpening} notify={notify}
        />
      )}
    </main>
  );
}

export { mergeCustomers };
