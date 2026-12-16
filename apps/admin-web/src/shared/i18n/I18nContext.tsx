import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type Locale,
  type MessageKey,
  type MessageVariables,
  translate,
} from './messages';

const LOCALE_STORAGE_KEY = 'openmole.locale';

interface I18nState {
  locale: Locale;
  setLocale(locale: Locale): void;
  applyDefaultLocale(locale: Locale): void;
  t(key: MessageKey, variables?: MessageVariables): string;
}

const I18nContext = createContext<I18nState | undefined>(undefined);

function readStoredLocale(): Locale | undefined {
  try {
    const value = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return value === 'zh-CN' || value === 'en-US' ? value : undefined;
  } catch {
    return undefined;
  }
}

function browserLocale(): Locale {
  const language = document.documentElement.lang || navigator.language;
  return language.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';
}

function persistLocale(locale: Locale) {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private browsing or hardened storage policies may reject writes.
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const storedLocale = readStoredLocale();
  const explicitPreference = useRef(Boolean(storedLocale));
  const [locale, setLocaleState] = useState<Locale>(
    () => storedLocale ?? browserLocale(),
  );

  const setLocale = useCallback((nextLocale: Locale) => {
    explicitPreference.current = true;
    persistLocale(nextLocale);
    setLocaleState(nextLocale);
  }, []);

  const applyDefaultLocale = useCallback((nextLocale: Locale) => {
    if (!explicitPreference.current) {
      setLocaleState(nextLocale);
    }
  }, []);

  const t = useCallback(
    (key: MessageKey, variables?: MessageVariables) =>
      translate(locale, key, variables),
    [locale],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<I18nState>(
    () => ({ locale, setLocale, applyDefaultLocale, t }),
    [applyDefaultLocale, locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
}
