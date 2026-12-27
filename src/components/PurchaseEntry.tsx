import { tr, useLang } from '../i18n';
import { useMemo, useState } from 'react';
import { formatINR } from '../core/money';
import { searchItems } from '../core/search';
import { newId } from '../data/storage';
import type { Item, Purchase, Supplier, SupplierPayment } from '../core/types';

export interface PurchaseDraft {
  supplier: { id?: string; name: string; phone: string };
  date: string;
  billRef: string;
  lines: Purchase['lines'];
}

interface PurchaseProps {
  suppliers: Supplier[];
  items: Item[];
  onSavePurchase: (p: Purchase) => void;
  onSaveSupplier: (s: Supplier) => Supplier;
  onClose?: () => void;
  notify: (msg: string) => void;
}

export default function PurchaseEntry({ suppliers, items, onSavePurchase, onSaveSupplier, onClose, notify }: PurchaseProps) {
  const { lang } = useLang();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [billRef, setBillRef] = useState('');
  const [query, setQuery] = useState('');
  const [lines, setLines] = useState<Purchase['lines']>([]);

  const results = useMemo(() => searchItems(items, query).slice(0, 6), [items, query]);
  const total = lines.reduce((s, l) => s + l.ratePaise * l.qty, 0);

  const addLine = (item: Item) => {
    setLines((ls) => {
      const rate = item.pricePaise ?? 0; // purchase rate is typed per line below; legacy inventory price is only a starting value
      const idx = ls.findIndex((l) => l.itemId === item.id && l.ratePaise === rate);
      if (idx >= 0) return ls.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, { itemId: item.id, name: item.name, brand: item.brand, model: item.model, category: item.category, unit: item.unit, ratePaise: rate, qty: 1 }];
    });
    setQuery('');
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let supplier: Supplier;
    if (supplierId) {
      supplier = suppliers.find((s) => s.id === supplierId) as Supplier;
    } else {
      if (!newName.trim()) { notify(tr(lang, "सप्लायर का नाम डालें या सूची से चुनें।")); return; }
      const now = new Date().toISOString();
      supplier = onSaveSupplier({ id: newId('SUP'), name: newName.trim(), phone: newPhone.trim(), aliases: [], createdAt: now, updatedAt: now });
    }
    if (!lines.length) { notify(tr(lang, "कम से कम एक सामान जोड़ें।")); return; }
    const now = new Date().toISOString();
    onSavePurchase({
      id: newId('PUR'), supplierId: supplier.id, supplierName: supplier.name,
      date: new Date(date + 'T12:00:00').toISOString(), billRef: billRef.trim() || undefined,
      lines, totalPaise: total, createdAt: now, updatedAt: now,
    });
    notify(tr(lang, `खरीद दर्ज — ${supplier.name} से ${formatINR(total)} का सामान आया, स्टॉक बढ़ गया।`));
    onClose?.();
  };

  return (
    <form className="card payment-entry" onSubmit={submit} aria-label={tr(lang, "खरीद दर्ज करें")}>
      <div className="voice-confirm-head">
        <h3>{tr(lang, "खरीद दर्ज करें (सप्लायर से माल आया)")}</h3>
        {onClose && <button type="button" onClick={onClose} aria-label={tr(lang, "खरीद फॉर्म बंद करें")}>✕</button>}
      </div>
      <label className="form-field">{tr(lang, "सप्लायर")}<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label={tr(lang, "सप्लायर चुनें")}>
          <option value="">{tr(lang, "— नया सप्लायर —")}</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {!supplierId && (
        <div className="payment-row">
          <label className="form-field">{tr(lang, "नए सप्लायर का नाम")}<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={tr(lang, "जैसे: Anchor distributor")} /></label>
          <label className="form-field">{tr(lang, "फ़ोन")}<input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} inputMode="tel" /></label>
        </div>
      )}
      <div className="payment-row">
        <label className="form-field">{tr(lang, "तारीख़")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="form-field">{tr(lang, "सप्लायर बिल # (ज़रूरी नहीं)")}<input value={billRef} onChange={(e) => setBillRef(e.target.value)} placeholder={tr(lang, "जैसे INV-2041")} /></label>
      </div>
      <label className="form-field">{tr(lang, "सामान खोजकर जोड़ें")}<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr(lang, "जैसे: anchor switch")} aria-label={tr(lang, "खरीद का सामान खोजें")} />
      </label>
      {query && (
        <ul className="inv-list">
          {results.map((item) => (
            <li key={item.id}>
              <span><strong>{item.brand} {item.name}</strong> · /{item.unit}</span>
              <button type="button" onClick={() => addLine(item)}>{tr(lang, "जोड़ें +")}</button>
            </li>
          ))}
          {results.length === 0 && <li>{tr(lang, "कोई सामान नहीं मिला।")}</li>}
        </ul>
      )}
      {lines.length > 0 && (
        <ul className="bill-lines">
          {lines.map((l, i) => (
            <li key={`${l.itemId}-${i}`} className="bill-line">
              <div className="bill-line-head">
                <strong>{l.brand} {l.name}</strong>
                <button type="button" className="link-danger" aria-label={tr(lang, "पंक्ति हटाएँ")} onClick={() => setLines((ls) => ls.filter((_, x) => x !== i))}>✕</button>
              </div>
              <div className="bill-line-row">
                <label>{tr(lang, "दर ₹")}<input type="number" min={0} step="0.01" value={l.ratePaise / 100}
                  onChange={(e) => setLines((ls) => ls.map((x, xi) => (xi === i ? { ...x, ratePaise: Math.round(parseFloat(e.target.value || '0') * 100) } : x)))} /></label>
                <label>{tr(lang, "मात्रा")}<input type="number" min={1} value={l.qty}
                  onChange={(e) => setLines((ls) => ls.map((x, xi) => (xi === i ? { ...x, qty: Math.max(1, Math.floor(parseFloat(e.target.value || '1')) || 1) } : x)))} /></label>
                <span className="line-total">{formatINR(l.ratePaise * l.qty)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="bill-actions">
        <button type="submit" className="primary" disabled={!lines.length}>{tr(lang, "खरीद जोड़ें — कुल")}{formatINR(total)}</button>
        {onClose && <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>}
      </div>
    </form>
  );
}

interface SupplierPayProps {
  suppliers: Supplier[];
  dueBySupplierId?: Record<string, number>;
  onSave: (p: SupplierPayment) => void;
  onClose?: () => void;
  notify: (msg: string) => void;
}

export function SupplierPaymentEntry({ suppliers, dueBySupplierId, onSave, onClose, notify }: SupplierPayProps) {
  const { lang } = useLang();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<SupplierPayment['method']>('cash');
  const [note, setNote] = useState('');
  const amountPaise = Math.round((parseFloat(amount || '0') || 0) * 100);
  const due = supplierId ? (dueBySupplierId?.[supplierId] ?? 0) : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) { notify(tr(lang, "पहले सप्लायर चुनें।")); return; }
    if (amountPaise <= 0) { notify(tr(lang, "सही रकम डालें।")); return; }
    const now = new Date().toISOString();
    onSave({ id: newId('SPAY'), supplierId, amountPaise, date: new Date(date + 'T12:00:00').toISOString(), method, note: note.trim() || undefined, source: 'manual', createdAt: now, updatedAt: now });
  };

  return (
    <form className="card payment-entry" onSubmit={submit} aria-label={tr(lang, "सप्लायर पेमेंट")}>
      <div className="voice-confirm-head">
        <h3>{tr(lang, "सप्लायर को पेमेंट करें")}</h3>
        {onClose && <button type="button" onClick={onClose} aria-label={tr(lang, "बंद करें")}>✕</button>}
      </div>
      <label className="form-field">{tr(lang, "सप्लायर")}<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label={tr(lang, "सप्लायर चुनें")}>
          {suppliers.length === 0 && <option value="">{tr(lang, "कोई सप्लायर नहीं")}</option>}
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{dueBySupplierId && dueBySupplierId[s.id] > 0 ? tr(lang, ` — देना ${formatINR(dueBySupplierId[s.id])}`) : ''}</option>)}
        </select>
      </label>
      {supplierId && <p className="voice-transcript">{tr(lang, "अभी देना बाकी:")}<strong>{formatINR(due)}</strong></p>}
      <div className="payment-row">
        <label className="form-field">{tr(lang, "रकम ₹")}<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="10000" aria-label={tr(lang, "रकम रुपये में")} /></label>
        <label className="form-field">{tr(lang, "तारीख़")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <div className="chips" role="group" aria-label={tr(lang, "पेमेंट का तरीका")}>
        {([['cash', tr(lang, "नकद")], ['upi', 'UPI'], ['bank', tr(lang, "बैंक")], ['cheque', tr(lang, "चेक")]] as Array<[SupplierPayment['method'], string]>).map(([m, label]) => (
          <button key={m} type="button" className={method === m ? 'chip active' : 'chip'} onClick={() => setMethod(m)}>{label}</button>
        ))}
      </div>
      <label className="form-field">{tr(lang, "नोट")}<input value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr(lang, "ज़रूरी नहीं")} /></label>
      <div className="bill-actions">
        <button type="submit" className="primary" disabled={!supplierId || amountPaise <= 0}>{formatINR(amountPaise)} {tr(lang, "पेमेंट करें")}</button>
        {onClose && <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>}
      </div>
    </form>
  );
}
