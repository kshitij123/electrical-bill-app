import { tr, useLang } from '../i18n';
import { useRef, useState } from 'react';
import type { Item } from '../core/types';
import { formatINR } from '../core/money';

interface Props {
  items: Item[];
  onChange: (items: Item[]) => void;
  onImportRaw: (raw: unknown) => number;
}

const blank = (): Item => ({ id: `item-${Date.now()}`, name: '', brand: '', category: 'Switch', model: '', aliases: [], pricePaise: 0, unit: 'pc', active: true });

export default function InventoryEditor({ items, onChange, onImportRaw }: Props) {
  const { lang } = useLang();
  const [draft, setDraft] = useState<Item>(blank());
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const save = () => {
    if (!draft.name.trim() || draft.pricePaise <= 0) { setMsg(tr(lang, "नाम और 0 से ज़्यादा कीमत ज़रूरी है।")); return; }
    const exists = items.some((i) => i.id === draft.id);
    onChange(exists ? items.map((i) => (i.id === draft.id ? draft : i)) : [...items, draft]);
    setMsg(tr(lang, `"${draft.name}" सेव हो गया।`));
    setDraft(blank());
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'inventory.json'; a.click(); URL.revokeObjectURL(a.href);
  };

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = [['id', 'name', 'brand', 'category', 'model', 'aliases', 'priceRupees', 'unit', 'active'],
      ...items.map((i) => [i.id, i.name, i.brand, i.category, i.model, i.aliases.join('|'), String(i.pricePaise / 100), i.unit, String(i.active)].map(esc).join(','))];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'inventory.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const n = onImportRaw(JSON.parse(await f.text()));
      setMsg(n ? tr(lang, `${n} सही सामान आयात हो गए (मौजूदा सूची बदल दी गई)।`) : tr(lang, "उस फ़ाइल में कोई सही सामान नहीं मिला।"));
    } catch { setMsg(tr(lang, "वह फ़ाइल JSON में पढ़ नहीं पाए।")); }
  };

  const field = (label: string, node: React.ReactNode) => (
    <label className="form-field">{label}{node}</label>
  );

  return (
    <section>
      <h2>{tr(lang, "सामान सूची (")}{items.length} {tr(lang, "सामान)")}</h2>
      <div className="editor-grid">
        <form className="card" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h3>{items.some((i) => i.id === draft.id) ? tr(lang, "सामान बदलें") : tr(lang, "नया सामान जोड़ें")}</h3>
          {field(tr(lang, "नाम *"), <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />)}
          {field(tr(lang, "ब्रांड"), <input value={draft.brand} onChange={(e) => setDraft({ ...draft, brand: e.target.value })} />)}
          {field(tr(lang, "श्रेणी"), <input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} list="cats" />)}
          <datalist id="cats">{Array.from(new Set(items.map((i) => i.category))).map((c) => <option key={c} value={c} />)}</datalist>
          {field(tr(lang, "मॉडल"), <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />)}
          {field(tr(lang, "अन्य नाम (कॉमा से अलग)"), (
            <input value={draft.aliases.join(', ')} onChange={(e) => setDraft({ ...draft, aliases: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
          ))}
          {field(tr(lang, "कीमत ₹ *"), (
            <input type="number" min={0} step="0.01" value={draft.pricePaise / 100}
              onChange={(e) => setDraft({ ...draft, pricePaise: Math.round(parseFloat(e.target.value || '0') * 100) })} />
          ))}
          {field(tr(lang, "इकाई"), <input value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />)}
          {field(tr(lang, "शुरुआती स्टॉक (खाली = स्टॉक ट्रैक नहीं)"), (
            <input type="number" step={1} value={draft.openingStockQty ?? ''}
              onChange={(e) => setDraft({ ...draft, openingStockQty: e.target.value === '' ? undefined : Math.floor(parseFloat(e.target.value || '0') || 0) })} />
          ))}
          {field(tr(lang, "कम स्टॉक चेतावनी (मात्रा)"), (
            <input type="number" step={1} min={0} value={draft.lowStockQty ?? ''}
              onChange={(e) => setDraft({ ...draft, lowStockQty: e.target.value === '' ? undefined : Math.max(0, Math.floor(parseFloat(e.target.value || '0') || 0)) })} />
          ))}
          <button className="primary" type="submit">{tr(lang, "सामान सेव करें")}</button>
          <button type="button" onClick={() => setDraft(blank())}>{tr(lang, "नया")}</button>
          {msg && <p className="msg">{msg}</p>}
        </form>

        <div className="card">
          <h3>{tr(lang, "आयात / निर्यात")}</h3>
          <p>{tr(lang, "बाद में यही सूची डेटाबेस में जाएगी — निर्यात से बैकअप रख लें।")}</p>
          <button type="button" onClick={exportJson}>{tr(lang, "JSON निर्यात करें")}</button>
          <button type="button" onClick={exportCsv}>{tr(lang, "CSV निर्यात करें")}</button>
          <button type="button" onClick={() => fileRef.current?.click()}>{tr(lang, "JSON आयात करें…")}</button>
          <input ref={fileRef} type="file" accept="application/json" hidden
            onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>

      <ul className="inv-list">
        {items.map((i) => (
          <li key={i.id} className={i.active ? '' : 'inactive'}>
            <span><strong>{i.brand} {i.name}</strong> · {i.category} · {formatINR(i.pricePaise)}{typeof i.openingStockQty === 'number' ? tr(lang, ` · शुरुआती स्टॉक ${i.openingStockQty}`) : ''}{i.active ? '' : tr(lang, " · निष्क्रिय")}</span>
            <span>
              <button type="button" onClick={() => setDraft(i)}>{tr(lang, "बदलें")}</button>
              <button type="button" onClick={() => onChange(items.map((x) => (x.id === i.id ? { ...x, active: !x.active } : x)))}>
                {i.active ? tr(lang, "बंद करें") : tr(lang, "चालू करें")}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
