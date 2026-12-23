import type { Dictionary, UiLanguage } from './messages';
import de from './locales/de';
import en from './locales/en';
import es from './locales/es';
import fr from './locales/fr';
import it from './locales/it';

/** Every language at once, for tests: importing it from the interface ships all of them. */
export const messages: Record<UiLanguage, Dictionary> = { en, fr, es, de, it };
