'use client';
import { getUiLanguage, subscribeLanguage } from './language';
import type { Dictionary, UiLanguage } from './messages';

/**
 * The texts of the interface language. Only that language is downloaded (the five together weigh
 * more than any page): it is asked for as soon as this module loads, beside the session check, and
 * the shell shows its text-free frame until both are there.
 */
const loaders: Record<UiLanguage, () => Promise<{ default: Dictionary }>> = {
  en: () => import('./locales/en'),
  fr: () => import('./locales/fr'),
  es: () => import('./locales/es'),
  de: () => import('./locales/de'),
  it: () => import('./locales/it'),
};

/** What the last-resort crash screen says, even when the language file is what failed to load. */
export const critical: Record<UiLanguage, Dictionary> = {
  en: {
    'error.generic': 'Something went wrong. Try again.',
    'common.retry': 'Retry',
  },
  fr: {
    'error.generic': 'Quelque chose a échoué. Réessaie.',
    'common.retry': 'Réessayer',
  },
  es: {
    'error.generic': 'Algo falló. Inténtalo de nuevo.',
    'common.retry': 'Reintentar',
  },
  de: {
    'error.generic': 'Etwas ist schiefgelaufen. Versuch es erneut.',
    'common.retry': 'Erneut versuchen',
  },
  it: {
    'error.generic': 'Qualcosa è andato storto. Riprova.',
    'common.retry': 'Riprova',
  },
};

export interface DictionaryState {
  /** Null until the first language is there; the previous one stays while another loads. */
  texts: Dictionary | null;
  /** The language file could not be loaded (network, or an update replaced it). */
  error: unknown;
}
const loaded = new Map<UiLanguage, Dictionary>();
const listeners = new Set<() => void>();
const empty: DictionaryState = { texts: null, error: null };
let state = empty;

function publish(next: DictionaryState) {
  state = next;
  listeners.forEach((listener) => listener());
}

async function load() {
  const language = getUiLanguage();
  try {
    const texts = loaded.get(language) ?? (await loaders[language]()).default;
    loaded.set(language, texts);
    // A slower earlier choice must not replace the current one.
    if (getUiLanguage() === language) publish({ texts, error: null });
  } catch (error) {
    if (getUiLanguage() === language) publish({ ...state, error });
  }
}

if (typeof window !== 'undefined') {
  subscribeLanguage(() => void load());
  void load();
}

export const getDictionary = () => state;
export const getServerDictionary = () => empty;
export function subscribeDictionary(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
