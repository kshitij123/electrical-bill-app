import { tr, useLang } from '../i18n';
import type { Settings } from '../core/types';
import { voiceUsageToday } from '../voice/voiceClient';

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
}

export default function SettingsForm({ settings, onChange }: Props) {
  const { lang } = useLang();
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  return (
    <section className="card settings-card">
      <h2>{tr(lang, "दुकान की सेटिंग")}</h2>
      <label className="form-field">{tr(lang, "दुकान का नाम")}<input value={settings.shopName} onChange={(e) => set('shopName', e.target.value)} /></label>
      <label className="form-field">{tr(lang, "विक्रेता का नाम (हर बिल पर विक्रेता के रूप में छपेगा)")}<input value={settings.sellerName} onChange={(e) => set('sellerName', e.target.value)} placeholder={tr(lang, "राजस्थान इलेक्ट्रिकल्स")} />
      </label>
      <label className="form-field">{tr(lang, "पता")}<input value={settings.address} onChange={(e) => set('address', e.target.value)} /></label>
      <label className="form-field">{tr(lang, "फ़ोन")}<input value={settings.phone} onChange={(e) => set('phone', e.target.value)} /></label>
      <label className="form-field">{tr(lang, "GSTIN (ज़रूरी नहीं)")}<input value={settings.gstin} onChange={(e) => set('gstin', e.target.value)} /></label>
      <label className="form-field">{tr(lang, "बिल नंबर का उपसर्ग (जैसे EB)")}<input value={settings.billPrefix} onChange={(e) => set('billPrefix', e.target.value)} /></label>
      <label className="form-field">{tr(lang, "कर %")}<input type="number" min={0} step="0.1" value={settings.taxPercent}
        onChange={(e) => set('taxPercent', parseFloat(e.target.value || '0'))} /></label>
      <label className="check-field">
        <input type="checkbox" checked={settings.taxInclusive} onChange={(e) => set('taxInclusive', e.target.checked)} />
        {tr(lang, "कीमतों में कर शामिल है (केवल ब्यौरा दिखाएँ)। टिक हटाएँ तो कर बिल के कुल योग पर ऊपर जुड़ेगा।")}</label>
      <label className="form-field">{tr(lang, "रसीद के नीचे का संदेश")}<input value={settings.footerNote} onChange={(e) => set('footerNote', e.target.value)} /></label>

      <h3>{tr(lang, "आवाज़ से बिलिंग (Sarvam)")}</h3>
      <label className="check-field">
        <input type="checkbox" checked={settings.voiceEnabled} onChange={(e) => set('voiceEnabled', e.target.checked)} />
        {tr(lang, "🎙 बोलकर सामान जोड़ने वाला बटन चालू करें। इसके लिए लोकल प्रॉक्सी चलना चाहिए (.env.local में SARVAM_API_KEY, फिर npm run proxy)।")}</label>
      <label className="form-field">{tr(lang, "आवाज़ से लिखने का तरीका (STT mode)")}<select value={settings.sttMode} onChange={(e) => set('sttMode', e.target.value as Settings['sttMode'])}>
          <option value="translit">{tr(lang, "रोमन हिंदी-मिक्स (translit) — सलाह दी जाती है")}</option>
          <option value="codemix">{tr(lang, "मिली-जुली भाषा (English + देवनागरी)")}</option>
          <option value="transcribe">{tr(lang, "मूल लिपि (transcribe)")}</option>
          <option value="translate">{tr(lang, "English में अनुवाद")}</option>
          <option value="verbatim">{tr(lang, "हू-ब-हू शब्द (verbatim)")}</option>
        </select>
      </label>
      <label className="form-field">{tr(lang, "समझने वाला मॉडल (reasoning model)")}<input value={settings.reasoningModel} onChange={(e) => set('reasoningModel', e.target.value)} />
      </label>
      <h3>{tr(lang, "खाता चैटबोट")}</h3>
      <label className="check-field">
        <input type="checkbox" checked={settings.chatEnabled !== false} onChange={(e) => set('chatEnabled', e.target.checked)} />
        {tr(lang, "💬 बोलकर/लिखकर सवाल पूछने वाला चैटबोट चालू करें (बिक्री, बाकी उधारी, वसूली के सवाल)। लिखकर पूछना ऑफ़लाइन भी काम करता है।")}</label>
      <label className="form-field">{tr(lang, "उधारी कितने दिन पुरानी हो तो लाल दिखाएँ (overdue days)")}<input type="number" min={1} step={1} value={settings.overdueDays ?? 30}
          onChange={(e) => set('overdueDays', Math.max(1, Math.floor(parseFloat(e.target.value || '30')) || 30))} />
      </label>
      <label className="form-field">{tr(lang, "दुकान का राज्य (GST के लिए — जैसे Rajasthan, Delhi, UP…)")}<input value={settings.shopState ?? ''} onChange={(e) => set('shopState', e.target.value)} placeholder={tr(lang, "जैसे: Rajasthan")} />
      </label>
      <label className="form-field">{tr(lang, "आम उधारी अवधि — कितने दिन में पेमेंट (default credit days)")}<input type="number" min={0} step={1} value={settings.defaultCreditDays ?? 30}
          onChange={(e) => set('defaultCreditDays', Math.max(0, Math.floor(parseFloat(e.target.value || '30')) || 0))} />
      </label>
      <p className="msg">{tr(lang, "आज इस डिवाइस पर आवाज़ के इस्तेमाल:")}{voiceUsageToday()} {tr(lang, "बार (खर्च पर नज़र रखने का काउंटर)।")}</p>
      <p className="msg">{tr(lang, "सेटिंग इस डिवाइस पर अपने आप सेव हो जाती है।")}</p>
    </section>
  );
}
