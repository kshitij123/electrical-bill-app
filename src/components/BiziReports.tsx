import { tr, useLang } from '../i18n';
import { useMemo, useState } from 'react';
import { computeDayBook, localDayISO } from '../core/daybook';
import { ageingCsv, dayBookCsv, partyLedgerCsv, salesRegisterCsv } from '../core/csv';
import { buildGstRegister, gstTotals } from '../core/gst';
import { ageingForLedger, computeLedger, dueDateOfBill } from '../core/ledger';
import { formatINR } from '../core/money';
import type { Bill, Customer, Expense, Payment, Purchase, SalesReturn, Settings, Supplier, SupplierPayment } from '../core/types';

interface Props {
  bills: Bill[];
  payments: Payment[];
  supplierPayments: SupplierPayment[];
  purchases: Purchase[];
  returns: SalesReturn[];
  expenses: Expense[];
  customers: Customer[];
  suppliers: Supplier[];
  settings: Settings;
  onSaveExpense: (e: { amountPaise: number; date: string; note: string }) => void;
  onImportOpening: (file: File) => void;
  notify: (msg: string) => void;
}

function downloadCsv(name: string, text: string) {
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export default function BiziReports(p: Props) {
  const { lang } = useLang();
  const [date, setDate] = useState(localDayISO());
  const [expAmount, setExpAmount] = useState('');
  const [expNote, setExpNote] = useState('');
  const now = useMemo(() => new Date(), []);

  const day = useMemo(() => computeDayBook(date, {
    bills: p.bills, payments: p.payments, supplierPayments: p.supplierPayments,
    purchases: p.purchases, returns: p.returns, expenses: p.expenses,
  }, p.settings), [date, p.bills, p.payments, p.supplierPayments, p.purchases, p.returns, p.expenses, p.settings]);

  const ageingRows = useMemo(() => p.customers
    .map((c) => ({ c, a: ageingForLedger(computeLedger(c, p.bills, p.payments, p.settings, p.returns, lang), p.settings, now), l: computeLedger(c, p.bills, p.payments, p.settings, p.returns, lang) }))
    .filter((r) => r.a.totalPaise > 0)
    .sort((x, y) => y.a.totalPaise - x.a.totalPaise), [p.customers, p.bills, p.payments, p.returns, p.settings, now, lang]);

  const gstRows = useMemo(() => buildGstRegister(p.bills, p.customers, p.settings)
    .filter((r) => new Date(r.dateISO).getMonth() === now.getMonth() && new Date(r.dateISO).getFullYear() === now.getFullYear()), [p.bills, p.customers, p.settings, now]);
  const gstTot = gstTotals(gstRows);

  const waLink = (phone: string, text: string) => {
    const digits = phone.replace(/\D/g, '');
    const num = digits.length === 10 ? `91${digits}` : digits;
    return digits.length >= 10 ? `https://wa.me/${num}?text=${encodeURIComponent(text)}` : null;
  };

  return (
    <section aria-label={tr(lang, "रोज़मेल और रिपोर्ट")}>
      <h2>{tr(lang, "रोज़मेल (Day Book) — आज का कैश हिसाब")}</h2>
      <div className="bills-tools">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={tr(lang, "रोज़मेल की तारीख़")} />
        <button type="button" onClick={() => downloadCsv(`daybook-${date}.csv`, dayBookCsv(date, { bills: p.bills, payments: p.payments, supplierPayments: p.supplierPayments, purchases: p.purchases, returns: p.returns, expenses: p.expenses }, p.settings))}>{tr(lang, "रोज़मेल Excel डाउनलोड")}</button>
      </div>
      <div className="dashboard-cards">
        <div className="dash-card"><span>{tr(lang, "सुबह कैश")}</span><strong>{formatINR(day.openingCashPaise)}</strong></div>
        <div className="dash-card"><span>{tr(lang, "वसूली आई")}</span><strong>{formatINR(day.collectionsInPaise)}</strong></div>
        <div className="dash-card"><span>{tr(lang, "सप्लायर पेमेंट गया")}</span><strong>{formatINR(day.supplierPaidPaise)}</strong></div>
        <div className="dash-card"><span>{tr(lang, "शाम कैश (बंद)")}</span><strong>{formatINR(day.closingCashPaise)}</strong></div>
      </div>
      <p className="empty">
        {tr(lang, "आज बिक्री")}{formatINR(day.salesPaise)} {tr(lang, "(उधारी सहित) · वापसी")}{formatINR(day.returnsPaise)} {tr(lang, "· खरीद उधारी")}{formatINR(day.purchasesPaise)} {tr(lang, "· निकासी/खर्च")}{formatINR(day.expensesPaise)}
      </p>
      {day.expensesList.length > 0 && (
        <ul className="inv-list" aria-label={tr(lang, "निकासी/खर्च")}>
          {day.expensesList.map((e) => (
            <li key={e.id}><span>{e.note?.trim() ? <strong>{e.note}</strong> : tr(lang, "निकासी/खर्च")} · {formatINR(e.amountPaise)}</span></li>
          ))}
        </ul>
      )}
      <form className="card payment-entry" onSubmit={(e) => { e.preventDefault(); const amt = Math.round((parseFloat(expAmount || '0') || 0) * 100); if (amt <= 0) { p.notify(tr(lang, "सही रकम डालें।")); return; } p.onSaveExpense({ amountPaise: amt, date: new Date(date + 'T12:00:00').toISOString(), note: expNote.trim() }); setExpAmount(''); setExpNote(''); }}>
        <h3>{tr(lang, "निकासी / खर्च जोड़ें (कैश कम होगा)")}</h3>
        <div className="payment-row">
          <label className="form-field">{tr(lang, "रकम ₹")}<input type="number" min={0} step="0.01" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} placeholder="1000" aria-label={tr(lang, "खर्च की रकम")} /></label>
          <label className="form-field">{tr(lang, "किसलिए?")}<input value={expNote} onChange={(e) => setExpNote(e.target.value)} placeholder={tr(lang, "जैसे: घर खर्च, दुकान खर्च")} /></label>
        </div>
        <button type="submit" className="primary">{tr(lang, "खर्च जोड़ें")}</button>
      </form>

      <h2>{tr(lang, "उधारी की उम्र (Ageing) — पहले पुराना वसूलें")}</h2>
      {ageingRows.length === 0 ? <p className="empty">{tr(lang, "कोई बाकी उधारी नहीं है।")}</p> : (
        <table className="statement-table">
          <thead><tr><th>{tr(lang, "ग्राहक")}</th><th>{tr(lang, "देय तिथि तक बाकी")}</th><th>0-30</th><th>31-60</th><th>61-90</th><th>90+</th><th>{tr(lang, "कुल बाकी")}</th><th></th></tr></thead>
          <tbody>
            {ageingRows.map(({ c, a, l }) => {
              const oldest = l.allocations.find((x) => x.remainingPaise > 0);
              const dueText = oldest ? tr(lang, `बाकी ${formatINR(l.duePaise)} (सबसे पुराना बिल #${oldest.bill.number}, देय ${new Date(dueDateOfBill(oldest.bill, c, p.settings)).toLocaleDateString('en-IN')})`) : tr(lang, `बाकी ${formatINR(l.duePaise)}`);
              const link = waLink(c.phone, tr(lang, `नमस्ते ${c.name}, ${p.settings.shopName} की ओर से — आपका बाकी ${formatINR(l.duePaise)} है। कृपया जल्द भुगतान करें। धन्यवाद${l.bills.length ? ` (बिल: ${l.allocations.filter((x) => x.remainingPaise > 0).map((x) => '#' + x.bill.number).join(', ')})` : ''}।`));
              return (
                <tr key={c.id}>
                  <td>{c.name}<br /><span className="empty">{dueText}</span></td>
                  <td>{formatINR(a.notDuePaise)}</td><td>{formatINR(a.d0_30Paise)}</td><td>{formatINR(a.d31_60Paise)}</td>
                  <td>{formatINR(a.d61_90Paise)}</td><td className={a.d90plusPaise > 0 ? 'due-red' : ''}>{formatINR(a.d90plusPaise)}</td>
                  <td><strong>{formatINR(a.totalPaise)}</strong></td>
                  <td>{link ? <a href={link} target="_blank" rel="noreferrer">{tr(lang, "WhatsApp याद दिलाएँ")}</a> : <span className="empty">{tr(lang, "फ़ोन नहीं")}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h2>{tr(lang, "GST रजिस्टर — इस महीने")}</h2>
      <p className="empty">
        {tr(lang, "कर योग्य बिक्री")}{formatINR(gstTot.taxablePaise)} · CGST {formatINR(gstTot.cgstPaise)} · SGST {formatINR(gstTot.sgstPaise)} ·
        IGST {formatINR(gstTot.igstPaise)} {tr(lang, "· कुल GST")}{formatINR(gstTot.taxPaise)}
        {gstRows.some((r) => r.stateUnknown) ? tr(lang, " — कुछ ग्राहकों का राज्य भरा नहीं है, उनका GST IGST में दिखाया है। ग्राहक खाते में राज्य भरें।") : ''}
      </p>
      {gstRows.length > 0 && (
        <table className="statement-table">
          <thead><tr><th>{tr(lang, "बिल #")}</th><th>{tr(lang, "तारीख़")}</th><th>{tr(lang, "ग्राहक")}</th><th>{tr(lang, "कर योग्य")}</th><th>GST</th><th>{tr(lang, "कुल")}</th></tr></thead>
          <tbody>{gstRows.map((r) => (
            <tr key={r.billNumber}><td>#{r.billNumber}</td><td>{new Date(r.dateISO).toLocaleDateString('en-IN')}</td><td>{r.customerName}</td><td>{formatINR(r.taxablePaise)}</td><td>{formatINR(r.taxPaise)}</td><td>{formatINR(r.totalPaise)}</td></tr>
          ))}</tbody>
        </table>
      )}

      <h2>{tr(lang, "Bizi / CA के लिए Excel फ़ाइलें")}</h2>
      <p className="empty">{tr(lang, "CA को भेजने या पुराने Bizi में डालने के लिए — ये CSV Excel में खुलती हैं।")}</p>
      <div className="bill-actions">
        <button type="button" onClick={() => downloadCsv('party-ledger.csv', partyLedgerCsv(p.customers, p.suppliers, p.bills, p.payments, p.supplierPayments, p.purchases, p.returns, p.settings))}>{tr(lang, "पार्टी खाता (Ledger)")}</button>
        <button type="button" onClick={() => downloadCsv('sales-register.csv', salesRegisterCsv(p.bills, p.customers, p.settings))}>{tr(lang, "बिक्री रजिस्टर (GST)")}</button>
        <button type="button" onClick={() => downloadCsv('ageing.csv', ageingCsv(p.customers, p.bills, p.payments, p.returns, p.settings, now))}>{tr(lang, "उधारी उम्र (Ageing)")}</button>
      </div>

      <h2>{tr(lang, "पुराना हिसाब (Bizi से) यहाँ लाएँ")}</h2>
      <p className="empty">
        {tr(lang, "Bizi/Excel से पार्टी-बाकी की CSV चुनें — कॉलम: नाम, फ़ोन, बाकी रकम, Dr/Cr, प्रकार (ग्राहक/सप्लायर), राज्य, GSTIN, दिन (credit days)। Dr = ग्राहक पर बाकी, Cr = देना बाकी। सामान-स्टॉक के लिए अलग CSV: सामान, मात्रा।")}</p>
      <label className="form-field">{tr(lang, "Bizi/Excel CSV फ़ाइल चुनें")}<input type="file" accept=".csv,text/csv" aria-label={tr(lang, "Bizi CSV आयात करें")}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onImportOpening(f); e.target.value = ''; }} />
      </label>
    </section>
  );
}
