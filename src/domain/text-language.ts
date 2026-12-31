/** Words that give a language away in a few lines of prose. */
const COMMON: Record<string, string[]> = {
  en: ['the', 'and', 'of', 'to', 'is', 'with', 'his', 'her', 'that', 'in'],
  fr: ['le', 'la', 'les', 'et', 'des', 'une', 'est', 'dans', 'qui', 'pour'],
  es: ['el', 'los', 'las', 'y', 'una', 'que', 'del', 'con', 'por', 'su'],
  de: ['der', 'die', 'das', 'und', 'ist', 'ein', 'mit', 'den', 'von', 'zu'],
  it: ['il', 'gli', 'che', 'di', 'una', 'è', 'della', 'con', 'per', 'un'],
};
/** The language a synopsis is written in, or null when nothing tells. */
export function textLanguage(text: string): string | null {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/\p{Script=Han}/u.test(text)) return 'zh-CN';
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const ranked = Object.entries(COMMON)
    .map(([lang, list]) => ({ lang, hits: words.filter((w) => list.includes(w)).length }))
    .sort((a, b) => b.hits - a.hits);
  return ranked[0].hits > ranked[1].hits ? ranked[0].lang : null;
}
