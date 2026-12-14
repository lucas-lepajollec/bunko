const LANGUAGE_CODES: Record<string, string> = {
  fre: 'fr',
  fra: 'fr',
  french: 'fr',
  eng: 'en',
  english: 'en',
  spa: 'es',
  spanish: 'es',
  ger: 'de',
  deu: 'de',
  german: 'de',
  ita: 'it',
  italian: 'it',
  por: 'pt',
  pob: 'pt',
  jpn: 'ja',
  japanese: 'ja',
  ara: 'ar',
  rus: 'ru',
  chi: 'zh',
  zho: 'zh',
  kor: 'ko',
  dut: 'nl',
  nld: 'nl',
  pol: 'pl',
  tur: 'tr',
  swe: 'sv',
  nor: 'no',
  dan: 'da',
  fin: 'fi',
  gre: 'el',
  ell: 'el',
  heb: 'he',
  hun: 'hu',
  cze: 'cs',
  ces: 'cs',
  rum: 'ro',
  ron: 'ro',
  vie: 'vi',
  tha: 'th',
  ind: 'id',
  ukr: 'uk',
};
export function languageOf(lang: string | undefined) {
  const value = (lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (!value) return null;
  return Object.hasOwn(LANGUAGE_CODES, value)
    ? LANGUAGE_CODES[value]
    : /^[a-z]{2}$/.test(value)
      ? value
      : null;
}

const names = new Map<string, Intl.DisplayNames>();
export function languageLabel(code: string, locale: string) {
  const language = languageOf(code);
  if (!language) return code;
  try {
    const tag = code.trim().replaceAll('_', '-');
    const region = /^[a-z]{2}-[a-z]{2}$/i.test(tag) ? tag : language;
    const display =
      names.get(locale) ?? new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' });
    names.set(locale, display);
    return display.of(region) ?? code;
  } catch {
    return code;
  }
}
