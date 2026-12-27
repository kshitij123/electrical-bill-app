import { tr, useLang } from '../i18n';
import type { Receipt } from '../core/print';
import { formatAmount } from '../core/money';

export default function ReceiptPreview({ receipt }: { receipt: Receipt }) {
  const { lang } = useLang();
  const picking = receipt.variant === 'picking';
  return (
    <div className={picking ? 'receipt receipt-picking' : 'receipt'}>
      <div className="r-center r-shop">{receipt.shopName}</div>
      {receipt.address && <div className="r-center">{receipt.address}</div>}
      {receipt.phoneLine && <div className="r-center">{receipt.phoneLine}</div>}
      {receipt.kindLabel && <div className="r-center r-kind">{receipt.kindLabel}</div>}
      <div className="r-row"><span>{receipt.billLabel}</span><span>{receipt.dateLabel}</span></div>
      {receipt.customerLine && <div className="r-row"><span>{receipt.customerLine}</span></div>}
      {receipt.sourceLine && <div className="r-row"><span>{receipt.sourceLine}</span></div>}
      <hr />
      {receipt.lines.length === 0 && <div className="r-center">{tr(lang, "(कोई सामान नहीं)")}</div>}
      {receipt.lines.map((l, i) => (
        <div key={i} className="r-item">
          <div className="r-row"><span className="r-label">{l.label}</span></div>
          <div className="r-row">
            <span className="r-detail">&nbsp;&nbsp;{l.detail}</span>
            <span>{l.amountPaise !== undefined ? formatAmount(l.amountPaise) : ''}</span>
          </div>
          {l.foundBox && (
            <div className="r-found-row">
              <span>{tr(lang, "मिला:")}</span>
              <span className="r-found-box" aria-hidden="true" />
              <span>{l.unit}</span>
            </div>
          )}
        </div>
      ))}
      <hr />
      {!picking && (
        <>
          <div className="r-row"><span>{tr(lang, "उप-कुल")}</span><span>{formatAmount(receipt.subtotalPaise)}</span></div>
          {receipt.discountPaise > 0 && (
            <div className="r-row"><span>{tr(lang, "छूट")}</span><span>−{formatAmount(receipt.discountPaise)}</span></div>
          )}
          {/* कर-योग्य + कर = कुल योग (both tax modes) — makes the breakup add up on sight. */}
          <div className="r-row"><span>{tr(lang, "कर-योग्य राशि")}</span><span>{formatAmount(receipt.taxablePaise)}</span></div>
          <div className="r-row"><span>{receipt.taxLabel}</span><span>{formatAmount(receipt.taxPaise)}</span></div>
          <div className="r-row r-total"><span>{tr(lang, "कुल योग")}</span><span>₹{formatAmount(receipt.totalPaise)}</span></div>
          <div className="r-words">{receipt.totalInWords} Rupees Only</div>
          <hr />
        </>
      )}
      <div className="r-center">{receipt.footer}</div>
    </div>
  );
}
