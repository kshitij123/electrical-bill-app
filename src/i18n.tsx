import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadLang, saveLang, tr, type Lang } from './lang';

export { tr, type Lang };

interface LangState {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (hindi: string) => string;
}

const LangContext = createContext<LangState>({ lang: 'hi', setLang: () => {}, t: (s) => s });

export function useLang(): LangState {
  return useContext(LangContext);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => loadLang());
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    saveLang(l);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'hi';
    document.title = lang === 'en' ? 'Rajasthan Electricals — Bill App' : 'राजस्थान इलेक्ट्रिकल्स — बिल ऐप';
  }, [lang]);
  const value = useMemo<LangState>(
    () => ({ lang, setLang, t: (hindi: string) => tr(lang, hindi) }),
    [lang, setLang],
  );
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

/** Top-bar English / हिंदी switcher. Item names are data and never translated. */
export function LanguageSwitcher() {
  const { lang, setLang, t } = useLang();
  return (
    <div className="lang-switch" role="group" aria-label={t('भाषा चुनें')}>
      <button
        type="button"
        className={lang === 'en' ? 'lang-btn active' : 'lang-btn'}
        aria-pressed={lang === 'en'}
        onClick={() => setLang('en')}
      >
        English
      </button>
      <button
        type="button"
        className={lang === 'hi' ? 'lang-btn active' : 'lang-btn'}
        aria-pressed={lang === 'hi'}
        onClick={() => setLang('hi')}
      >
        हिंदी
      </button>
    </div>
  );
}
