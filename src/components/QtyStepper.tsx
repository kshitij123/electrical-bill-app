import { tr, useLang } from '../i18n';
interface Props {
  qty: number;
  onChange: (qty: number) => void;
}

export default function QtyStepper({ qty, onChange }: Props) {
  const { lang } = useLang();
  return (
    <div className="stepper" role="group" aria-label={tr(lang, "मात्रा")}>
      <button type="button" onClick={() => onChange(qty - 1)} aria-label={tr(lang, "मात्रा घटाएँ")}>−</button>
      <input
        type="number" min={0} value={qty} aria-label={tr(lang, "मात्रा")}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
      />
      <button type="button" onClick={() => onChange(qty + 1)} aria-label={tr(lang, "मात्रा बढ़ाएँ")}>+</button>
    </div>
  );
}
