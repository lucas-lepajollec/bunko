'use client';
import { languageLabel } from './source-language';
import { numberFormat } from '@/lib/intl';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { critical, getDictionary, getServerDictionary, subscribeDictionary } from './dictionary';
import { BCP47, interpolate, type Dictionary, type UiLanguage } from './messages';
import { getUiLanguage, setUiLanguage, subscribeLanguage } from './language';
import { forVideoServer, useVideoServer } from './video-server';

type Translate = (key: string, variables?: Record<string, string | number>) => string;
interface I18nValue {
  language: UiLanguage;
  locale: string;
  sourceLanguage: (code: string) => string;
  setLanguage: (language: UiLanguage) => void;
  t: Translate;
  /** The texts are there. Until then only text-free frames may show. */
  ready: boolean;
  /** The language file failed to load and there is nothing to show instead. */
  failure: unknown;
  /** Locale-aware number formatting (chapter counts, sizes). */
  n: (value: number, options?: Intl.NumberFormatOptions) => string;
}
const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({
  children,
  initial = null,
}: {
  children?: ReactNode;
  /** Texts known up front, for a render without a browser (tests). */
  initial?: Dictionary | null;
}) {
  const language = useSyncExternalStore(subscribeLanguage, getUiLanguage, () => 'en' as UiLanguage);
  const dictionary = useSyncExternalStore(subscribeDictionary, getDictionary, getServerDictionary);
  const texts = dictionary.texts ?? initial;
  const { error } = dictionary;
  const setLanguage = setUiLanguage;
  // Texts naming Jellyfin name Emby when that is the server connected.
  const server = useVideoServer();
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const value = useMemo<I18nValue>(() => {
    const locale = BCP47[language];
    const text = (key: string) => texts?.[key] ?? critical[language][key] ?? key;
    return {
      ready: texts !== null,
      failure: texts ? null : error,
      language,
      locale,
      setLanguage,
      sourceLanguage: (code) =>
        code === 'all' ? text('sources.allLanguages') : languageLabel(code, language),
      t: (key, variables) => forVideoServer(interpolate(text(key), variables), server),
      n: (value, options) => numberFormat(locale, options).format(value),
    };
  }, [language, texts, error, setLanguage, server]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used within I18nProvider');
  return context;
}
