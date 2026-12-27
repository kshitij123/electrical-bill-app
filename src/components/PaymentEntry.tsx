import { tr, useLang } from '../i18n';
import { useMemo, useState } from 'react';
import { formatINR } from '../core/money';
import { billBelongsToCustomer } from '../core/customers';
import { billAmountPaise } from '../core/ledger';
import { isPakka } from '../core/types';
import type { Bill, Customer, PaymentMethod, Settings } from '../core/types';

export interface PaymentDraft {
  customerId: string;
  amountPaise: number;
  date: string;
  method: PaymentMethod;
  note: string;
  billId?: string;
}

interface Props {
  customers: Customer[];
  /** Customer's पक्का bills to optionally link this payment to (Guide Step 10.4); optional. */
  bills?: Bill[];
  /** Current due per customer id (for the advance hint); optional. */
  dueByCustomerId?: Record<string, number>;
  /** Settings for snapshot-aware bill amounts in the link dropdown; optional. */
  settings?: Settings;
  initial?: Partial<PaymentDraft>;
  onSave: (draft: PaymentDraft) => void;
  onClose?: () => void;
  notify: (msg: string) => void;
}

const todayISO = () => new Date().toISOString().slice(0, 10);

export default function PaymentEntry({ customers, bills = [], dueByCustomerId, settings, initial, onSave, onClose, notify }: Props) {
  const { lang } = useLang();
  const [customerId, setCustomerId] = useState(initial?.customerId ?? customers[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const [amount, setAmount] = useState(initial?.amountPaise ? String(initial.amountPaise / 100) : '');
  const [date, setDate] = useState((initial?.date ?? todayISO()).slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>(initial?.method ?? 'cash');
  const [note, setNote] = useState(initial?.note ?? '');
  const [billId, setBillId] = useState(initial?.billId ?? '');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().includes(q)) || c.phone.includes(q));
  }, [customers, search]);

  const customer = customers.find((c) => c.id === customerId);
  const customerBills = useMemo(
    // Same belonging rule as the ledger (id OR phone OR name/alias) — a strict
    // customerId filter hid bills whose snapshot linked to a duplicate master.
    () => (customer ? bills.filter((b) => isPakka(b) && billBelongsToCustomer(b, customer)) : []).sort((x, y) => x.number - y.number),
    [bills, customer],
  );
  const billAmount = (b: Bill): number =>
    settings ? billAmountPaise(b, settings) : Math.max(0, b.totalPaise ?? b.lines.reduce((s, l) => s + l.ratePaise * l.qty, 0) - (b.discountPaise || 0));

  const amountPaise = Math.round((parseFloat(amount || '0') || 0) * 100);
  const due = customerId ? (dueByCustomerId?.[customerId] ?? 0) : 0;
  const isAdvance = amountPaise > 0 && due >= 0 && amountPaise > due;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) { notify(tr(lang, "पहले ग्राहक चुनें।")); return; }
    if (amountPaise <= 0) { notify(tr(lang, "सही रकम डालें।")); return; }
    onSave({ customerId, amountPaise, date: new Date(date + 'T12:00:00').toISOString(), method, note: note.trim(), billId: billId || initial?.billId });
  };

  return (
    <form className="card payment-entry" onSubmit={submit} aria-label={tr(lang, "पेमेंट जोड़ें")}>
      <div className="voice-confirm-head">
        <h3>{tr(lang, "पेमेंट जोड़ें (उधारी वसूली)")}</h3>
        {onClose && <button type="button" onClick={onClose} aria-label={tr(lang, "पेमेंट फॉर्म बंद करें")}>✕</button>}
      </div>
      <label className="form-field">{tr(lang, "ग्राहक खोजें")}<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr(lang, "नाम या फ़ोन लिखें…")} />
      </label>
      <label className="form-field">{tr(lang, "ग्राहक")}<select value={customerId} onChange={(e) => { setCustomerId(e.target.value); setBillId(''); }} aria-label={tr(lang, "ग्राहक चुनें")}>
          {customers.length === 0 && <option value="">{tr(lang, "कोई ग्राहक नहीं — पहले बिल में नाम डालें")}</option>}
          {filtered.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}{dueByCustomerId && dueByCustomerId[c.id] > 0 ? tr(lang, ` — बाकी ${formatINR(dueByCustomerId[c.id])}`) : ''}
            </option>
          ))}
        </select>
      </label>
      {customerBills.length > 0 && (
        <label className="form-field">{tr(lang, "किसी बिल से जोड़ें (ज़रूरी नहीं)")}
          <select value={billId} onChange={(e) => setBillId(e.target.value)} aria-label={tr(lang, "किसी बिल से जोड़ें (ज़रूरी नहीं)")}>
            <option value="">{tr(lang, "— अपने-आप सबसे पुराने बिल में —")}</option>
            {customerBills.map((b) => (
              <option key={b.id} value={b.id}>{tr(lang, "बिल #")}{b.number} — {formatINR(billAmount(b))}</option>
            ))}
          </select>
        </label>
      )}
      {customerId && dueByCustomerId && (
        <p className="voice-transcript">{tr(lang, "अभी बाकी:")}<strong>{formatINR(due)}</strong></p>
      )}
      <div className="payment-row">
        <label className="form-field">{tr(lang, "रकम ₹")}<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5000" aria-label={tr(lang, "रकम रुपये में")} />
        </label>
        <label className="form-field">{tr(lang, "तारीख़")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={tr(lang, "पेमेंट की तारीख़")} />
        </label>
      </div>
      <div className="chips" role="group" aria-label={tr(lang, "पेमेंट का तरीका")}>
        {([['cash', tr(lang, "नकद")], ['upi', 'UPI'], ['bank', tr(lang, "बैंक")], ['cheque', tr(lang, "चेक")]] as Array<[PaymentMethod, string]>).map(([m, label]) => (
          <button key={m} type="button" className={method === m ? 'chip active' : 'chip'} onClick={() => setMethod(m)}>{label}</button>
        ))}
      </div>
      <label className="form-field">{tr(lang, "नोट (ज़रूरी नहीं)")}<input value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr(lang, "जैसे: UPI से भेजे")} />
      </label>
      {isAdvance && <p className="voice-low">{tr(lang, "यह रकम बाकी से ज़्यादा है — बची हुई रकम एडवांस जमा होगी।")}</p>}
      <div className="bill-actions">
        <button type="submit" className="primary" disabled={!customerId || amountPaise <= 0}>
          {formatINR(amountPaise)} {tr(lang, "पेमेंट जोड़ें")}</button>
        {onClose && <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>}
      </div>
    </form>
  );
}
