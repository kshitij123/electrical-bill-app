import { tr, useLang } from '../i18n';
import { useMemo, useState } from 'react';
import type { Item } from '../core/types';
import { formatINR } from '../core/money';
import { searchItems } from '../core/search';
import type { VoiceParseResult } from '../voice/types';
import QtyStepper from './QtyStepper';

/**
 * qty = spoken/found quantity; ratePaise = per-piece price (paise) confirmed here.
 * rateSpoken distinguishes a price the shopkeeper actually said/edited from the
 * legacy inventory-price fallback shown as a starting value.
 */
export interface ConfirmedVoiceLine { item: Item; qty: number; ratePaise: number; rateSpoken: boolean; }

export interface ConfirmedParties { customerName: string; customerPhone: string; referenceBillNumber: string; }

interface Props {
  result: VoiceParseResult;
  items: Item[];
  onConfirm: (lines: ConfirmedVoiceLine[], parties: ConfirmedParties) => void;
  onClose: () => void;
  /** पक्का entry: itemIds already on the linked कच्चा bill — others are flagged नया. */
  kacchaItemIds?: string[];
}

interface EditableLine {
  itemId: string | null;
  qty: number;
  /** Per-piece rate in paise: spoken rate when heard, else legacy inventory price, else 0. */
  ratePaise: number;
  rateSpoken: boolean;
  spokenText: string;
  confidence: number;
  chosenByUser: boolean;
}

export default function VoiceConfirmPanel({ result, items, onConfirm, onClose, kacchaItemIds }: Props) {
  const { lang } = useLang();
  const [lines, setLines] = useState<EditableLine[]>(() =>
    result.lines.map((l) => ({
      itemId: l.itemId, qty: l.quantity,
      ratePaise: l.ratePaise ?? items.find((i) => i.id === l.itemId)?.pricePaise ?? 0,
      rateSpoken: l.ratePaise !== undefined,
      spokenText: l.spokenText, confidence: l.confidence, chosenByUser: false,
    })),
  );
  const [customerName, setCustomerName] = useState(result.customerName ?? '');
  const [customerPhone, setCustomerPhone] = useState(result.customerPhone ?? '');
  const [referenceBillNumber, setReferenceBillNumber] = useState(result.referenceBillNumber ?? '');
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const candidatesFor = (l: EditableLine): Item[] => searchItems(items, l.spokenText).slice(0, 3);

  const patch = (idx: number, p: Partial<EditableLine>) =>
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...p } : l)));

  const ready = lines.map((l, idx) => ({ l, idx })).filter(({ l }) => l.itemId && byId.has(l.itemId));
  const confirm = () => {
    onConfirm(
      // qty 0 preserved: on a पक्का bill it means "not found" (line removed when the bill is built).
      ready.map(({ l }) => ({ item: byId.get(l.itemId as string) as Item, qty: Math.max(0, Math.floor(l.qty) || 0), ratePaise: Math.max(0, Math.round(l.ratePaise) || 0), rateSpoken: l.rateSpoken })),
      {
        customerName: customerName.trim(), customerPhone: customerPhone.trim(),
        referenceBillNumber: referenceBillNumber.replace(/[^\d]/g, '').slice(0, 8),
      },
    );
    onClose();
  };

  return (
    <section className="voice-confirm card" aria-label={tr(lang, "आवाज़ के सामान की पुष्टि करें")}>
      <div className="voice-confirm-head">
        <h3>{tr(lang, "मिले सामान — जोड़ने से पहले जाँचें")}</h3>
        <button type="button" onClick={onClose} aria-label={tr(lang, "आवाज़ के नतीजे रद्द करें")}>✕</button>
      </div>
      <p className="voice-transcript">“{result.transcript}”</p>
      <label className="form-field">{tr(lang, "ग्राहक का नाम (आवाज़ से — जाँचें / बदलें)")}<input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={tr(lang, "ग्राहक का नाम (ज़रूरी नहीं)")} />
      </label>
      <label className="form-field">{tr(lang, "ग्राहक का फ़ोन (ज़रूरी नहीं)")}<input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder={tr(lang, "फ़ोन नंबर (ज़रूरी नहीं)")} inputMode="tel" />
      </label>
      <label className="form-field">{tr(lang, "कच्चा बिल # (पक्का बिल के लिए — आवाज़ से या लिखें)")}<input value={referenceBillNumber} onChange={(e) => setReferenceBillNumber(e.target.value.replace(/[^\d]/g, ''))}
          placeholder={tr(lang, "जैसे 1042 (सिर्फ़ पक्का बिल के लिए)")} inputMode="numeric" />
      </label>
      <ul className="bill-lines">
        {lines.map((l, idx) => {
          const item = l.itemId ? byId.get(l.itemId) : undefined;
          const lowConf = !item || (l.confidence < 0.6 && !l.chosenByUser);
          const cands = item ? [] : candidatesFor(l);
          return (
            <li key={idx} className={lowConf ? 'bill-line voice-low' : 'bill-line'}>
              <div className="bill-line-head">
                {item ? (
                  <strong>{item.brand} {item.name}{item.model ? ` · ${item.model}` : ''}{kacchaItemIds && !kacchaItemIds.includes(item.id) ? tr(lang, " · नया") : ''}</strong>
                ) : (
                  <strong>❓ {l.spokenText} {tr(lang, "— नहीं मिला")}</strong>
                )}
                <button type="button" className="link-danger" onClick={() => setLines((ls) => ls.filter((_, i) => i !== idx))} aria-label={tr(lang, "यह पंक्ति हटाएँ")}>✕</button>
              </div>
              <div className="bill-line-row">
                <span className="voice-spoken">{tr(lang, "कहा: “")}{l.spokenText}”{lowConf ? tr(lang, " · कृपया पुष्टि करें") : ''}</span>
                <QtyStepper qty={l.qty} onChange={(q) => patch(idx, { qty: Math.max(0, q) })} />
                {item && (
                  <>
                    <label className="form-field">{tr(lang, "दर ₹ प्रति नग")}
                      <input type="number" min={0} step="0.01" aria-label={tr(lang, "दर ₹ प्रति नग")} value={l.ratePaise / 100}
                        onChange={(e) => patch(idx, { ratePaise: Math.max(0, Math.round(parseFloat(e.target.value || '0') * 100) || 0), rateSpoken: true })} />
                    </label>
                    <span className="line-total">{formatINR(l.ratePaise * Math.max(1, l.qty))}</span>
                  </>
                )}
              </div>
              {!item && cands.length > 0 && (
                <div className="voice-cands">
                  <span>{tr(lang, "क्या आपका मतलब था:")}</span>
                  {cands.map((c) => (
                    <button key={c.id} type="button" onClick={() => patch(idx, { itemId: c.id, chosenByUser: true, confidence: 1, ratePaise: l.ratePaise || c.pricePaise || 0 })}>
                      {c.brand} {c.name}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="bill-actions">
        <button type="button" className="primary" disabled={ready.length === 0} onClick={confirm}>
          {ready.length} {tr(lang, "सामान बिल में जोड़ें")}</button>
        <button type="button" onClick={onClose}>{tr(lang, "रद्द करें")}</button>
      </div>
    </section>
  );
}
