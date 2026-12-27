import { tr, useLang } from '../i18n';
import { useMemo, useState } from 'react';
import { formatINR } from '../core/money';
import type { Bill, Customer, Item, SalesReturn } from '../core/types';

interface Props {
  customer: Customer;
  customerBills: Bill[];
  items: Item[];
  onSave: (r: Omit<SalesReturn, 'id' | 'createdAt'>) => void;
  onClose: () => void;
  notify: (msg: string) => void;
}

/** Sales return / credit note: customer returns goods against a पक्का bill. Credits khata + stock-in automatically. */
export default function SalesReturnEntry({ customer, customerBills, items, onSave, onClose, notify }: Props) {
  const { lang } = useLang();
  const [billNumber, setBillNumber] = useState(customerBills[customerBills.length - 1]?.number ?? '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const bill = useMemo(() => customerBills.find((b) => b.number === billNumber), [customerBills, billNumber]);
  const [picked, setPicked] = useState<Record<string, number>>({});

  const qtyOf = (itemId: string) => picked[itemId] ?? 0;
  const lines = (bill?.lines ?? []).flatMap((l) => {
    const q = Math.min(qtyOf(l.itemId), l.qty);
    if (q <= 0) return [];
    const item = items.find((i) => i.id === l.itemId);
    return [{ itemId: l.itemId, name: l.name, brand: l.brand, model: l.model, category: l.category ?? item?.category, unit: l.unit, ratePaise: l.ratePaise, qty: q }];
  });
  const total = lines.reduce((s, l) => s + l.ratePaise * l.qty, 0);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lines.length) { notify(tr(lang, "वापसी के लिए कम से कम एक सामान चुनें।")); return; }
    if (!items.length && !bill) { notify(tr(lang, "बिल नहीं मिला।")); return; }
    onSave({
      customerId: customer.id, billId: bill?.id, billNumber: bill?.number,
      date: new Date(date + 'T12:00:00').toISOString(), lines, amountPaise: total,
      note: note.trim() || undefined,
    });
    onClose();
  };

  return (
    <form className="card payment-entry" onSubmit={submit} aria-label={tr(lang, "वापसी डालें")}>
      <div className="voice-confirm-head">
        <h3>{customer.name} {tr(lang, "— सामान वापसी (Credit Note)")}</h3>
        <button type="button" onClick={onClose} aria-label={tr(lang, "वापसी बंद करें")}>✕</button>
      </div>
      <div className="payment-row">
        <label className="form-field">{tr(lang, "मूल बिल")}<select value={billNumber} onChange={(e) => { setBillNumber(Number(e.target.value)); setPicked({}); }} aria-label={tr(lang, "मूल बिल चुनें")}>
            {customerBills.length === 0 && <option value="">{tr(lang, "कोई बिल नहीं")}</option>}
            {customerBills.map((b) => <option key={b.id ?? b.number} value={b.number}>{tr(lang, "बिल #")}{b.number} — {new Date(b.savedAt || b.createdAt).toLocaleDateString('en-IN')}</option>)}
          </select>
        </label>
        <label className="form-field">{tr(lang, "तारीख़")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      {bill ? (
        <ul className="bill-lines">
          {bill.lines.map((l) => (
            <li key={l.itemId} className="bill-line">
              <div className="bill-line-head"><strong>{l.brand} {l.name}</strong><span>{tr(lang, "बेचा:")}{l.qty} {l.unit} · {formatINR(l.ratePaise)}</span></div>
              <div className="bill-line-row">
                <label>{tr(lang, "वापस आया मात्रा")}<input type="number" min={0} max={l.qty} value={qtyOf(l.itemId)}
                    onChange={(e) => setPicked((p) => ({ ...p, [l.itemId]: Math.min(l.qty, Math.max(0, Math.floor(parseFloat(e.target.value || '0')) || 0)) }))}
                    aria-label={tr(lang, `वापसी मात्रा ${l.name}`)} />
                </label>
                {qtyOf(l.itemId) > 0 && <span className="line-total">{formatINR(qtyOf(l.itemId) * l.ratePaise)}</span>}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="empty">{tr(lang, "इस ग्राहक का कोई पक्का बिल नहीं मिला — वापसी के लिए बिल चाहिए।")}</p>}
      <label className="form-field">{tr(lang, "कारण (ज़रूरी नहीं)")}<input value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr(lang, "जैसे: खराब निकला, ज़्यादा दिया था")} /></label>
      <p className="voice-transcript">{tr(lang, "खाते में")}{formatINR(total)} {tr(lang, "जमा होगा और स्टॉक में सामान वापस जुड़ेगा।")}</p>
      <div className="bill-actions">
        <button type="submit" className="primary" disabled={!lines.length}>{tr(lang, "वापसी जोड़ें —")}{formatINR(total)}</button>
        <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>
      </div>
    </form>
  );
}
