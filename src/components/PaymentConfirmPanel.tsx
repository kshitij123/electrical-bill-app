import { tr, useLang } from '../i18n';
import { useState } from 'react';
import { formatINR } from '../core/money';
import type { Customer, PaymentMethod } from '../core/types';
import type { ProposedPayment } from '../core/chatParse';

interface Props {
  proposal: ProposedPayment;
  transcript: string;
  customers: Customer[];
  /** Balance due before this payment (paise), for display only. */
  dueBeforePaise?: number;
  onConfirm: (p: Required<Pick<ProposedPayment, 'amountPaise' | 'method'>> & { customerId: string; date?: string; note?: string }) => void;
  onClose: () => void;
}

const METHOD_LABEL: Record<PaymentMethod, string> = { cash: 'नकद (Cash)', upi: 'UPI', bank: 'बैंक', cheque: 'चेक' };

/** Voice/text payment proposal — nothing is saved until the shopkeeper taps confirm. */
export default function PaymentConfirmPanel({ proposal, transcript, customers, dueBeforePaise, onConfirm, onClose }: Props) {
  const { lang } = useLang();
  const [customerId, setCustomerId] = useState(proposal.customerId ?? customers.find((c) => c.name.toLowerCase() === (proposal.customerName ?? '').toLowerCase())?.id ?? '');
  const [amount, setAmount] = useState(String(proposal.amountPaise / 100));
  const [method, setMethod] = useState<PaymentMethod>(proposal.method);
  const [date, setDate] = useState((proposal.date ?? new Date().toISOString()).slice(0, 10));
  const [error, setError] = useState('');

  const amountPaise = Math.round((parseFloat(amount || '0') || 0) * 100);
  const dueAfter = dueBeforePaise !== undefined ? dueBeforePaise - amountPaise : undefined;

  const confirm = () => {
    if (!customerId) { setError(tr(lang, "ग्राहक चुनें — सूची में नाम न हो तो नए ग्राहक के नाम से बिल बनाएँ, फिर पेमेंट जोड़ें।")); return; }
    if (amountPaise <= 0) { setError(tr(lang, "सही रकम डालें।")); return; }
    onConfirm({ customerId, amountPaise, method, date: new Date(date + 'T12:00:00').toISOString() });
    onClose();
  };

  return (
    <section className="voice-confirm card" aria-label={tr(lang, "पेमेंट की पुष्टि करें")}>
      <div className="voice-confirm-head">
        <h3>{tr(lang, "मिला पेमेंट — जोड़ने से पहले जाँचें")}</h3>
        <button type="button" onClick={onClose} aria-label={tr(lang, "पेमेंट रद्द करें")}>✕</button>
      </div>
      <p className="voice-transcript">“{transcript}”</p>
      <label className="form-field">{tr(lang, "ग्राहक")}<select value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label={tr(lang, "पेमेंट का ग्राहक")}>
          <option value="">{tr(lang, "— ग्राहक चुनें —")}</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {proposal.customerName && !customerId && <p className="voice-low">{tr(lang, "आवाज़ से नाम:")}{proposal.customerName} {tr(lang, "— ऊपर से सही ग्राहक चुनें।")}</p>}
      <div className="payment-row">
        <label className="form-field">{tr(lang, "रकम ₹")}<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={tr(lang, "पेमेंट की रकम")} />
        </label>
        <label className="form-field">{tr(lang, "तारीख़")}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={tr(lang, "पेमेंट की तारीख़")} />
        </label>
      </div>
      <div className="chips" role="group" aria-label={tr(lang, "पेमेंट का तरीका")}>
        {(Object.entries(METHOD_LABEL) as Array<[PaymentMethod, string]>).map(([m, label]) => (
          <button key={m} type="button" className={method === m ? 'chip active' : 'chip'} onClick={() => setMethod(m)}>{tr(lang, label)}</button>
        ))}
      </div>
      <p className="voice-transcript">
        {formatINR(amountPaise)} {tr(lang, METHOD_LABEL[method])} {tr(lang, "जमा होगा।")}{dueBeforePaise !== undefined && amountPaise > 0 && (
          <> {tr(lang, "अभी बाकी")}{formatINR(dueBeforePaise)} → {dueAfter !== undefined && dueAfter > 0 ? tr(lang, `बाकी बचेगा ${formatINR(dueAfter)}`) : dueAfter !== undefined && dueAfter < 0 ? tr(lang, `एडवांस बचेगा ${formatINR(-dueAfter)}`) : tr(lang, "खाता साफ़ हो जाएगा")}</>
        )}
      </p>
      {error && <p className="voice-low" role="alert">{error}</p>}
      <div className="bill-actions">
        <button type="button" className="primary" disabled={amountPaise <= 0} onClick={confirm}>
          {formatINR(amountPaise)} {tr(lang, "पेमेंट खाते में जोड़ें")}</button>
        <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>
      </div>
    </section>
  );
}
