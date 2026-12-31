import { createHash } from 'node:crypto';
import { textLanguage } from '@/domain/text-language';
import { ensureAnimeIds, idsOfAnilist } from './anime-ids';
import { mediaDetail } from './catalog';
import { AppError } from './errors';
import { decodeEntities } from './html-text';
import { requestJson } from './http';
import { cached } from './metadata-cache';
import { tmdbConfigured, tmdbOverview } from './tmdb';

/**
 * A synopsis in the interface language, when someone asks for it on a sheet. TMDB's own localized text
 * first when the anime is there (written by people), else MyMemory: a public translation API,
 * free and without an account (5,000 characters a day per address), so every answer is kept.
 */
const KEEP = 365 * 24 * 3600_000;
const MAX_CHARS = 4500;
/** MyMemory takes 500 bytes of text per request. */
const MAX_BYTES = 480;
let restUntil = 0;
export const resetSynopsisRest = () => (restUntil = 0);

const bytes = (s: string) => Buffer.byteLength(s);
/** One paragraph in pieces the service accepts, cut between sentences, else between words. */
export function chunks(paragraph: string): string[] {
  const out: string[] = [];
  let current = '';
  const add = (piece: string) => {
    const joined = current ? `${current} ${piece}` : piece;
    if (bytes(joined) <= MAX_BYTES) current = joined;
    else {
      if (current) out.push(current);
      current = piece;
    }
  };
  for (const sentence of paragraph.split(/(?<=[.!?…。！？])\s*(?=\S)/u))
    if (bytes(sentence) <= MAX_BYTES) add(sentence);
    else
      for (const word of sentence.split(/\s+/)) {
        // Scripts without spaces: cut by characters.
        if (bytes(word) <= MAX_BYTES) add(word);
        else for (let i = 0; i < word.length; i += 150) add(word.slice(i, i + 150));
      }
  if (current) out.push(current);
  return out;
}

async function translate(q: string, from: string, to: string): Promise<string> {
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', q);
  url.searchParams.set('langpair', `${from}|${to}`);
  const answer = await requestJson<{
    responseStatus?: number | string;
    quotaFinished?: boolean | null;
    responseData?: { translatedText?: string | null };
  }>(url, {}, 8000).catch(() => {
    throw new AppError('TRANSLATION_UNAVAILABLE', 'The translation service did not answer', 502);
  });
  const text = answer.responseData?.translatedText;
  if (Number(answer.responseStatus) !== 200 || answer.quotaFinished || !text) {
    // The day's free characters are used up: asked again later, the original shows meanwhile.
    restUntil = Date.now() + 3600_000;
    throw new AppError('TRANSLATION_UNAVAILABLE', 'The translation service refused the text', 502);
  }
  return decodeEntities(text);
}

/** A text in `to`, or null when it already is. */
export async function translatedText(text: string, to: string): Promise<string | null> {
  // "(Source: …)" credits are left out: they are not part of the story.
  const clean = text.replace(/[([](?:source|written by)\b[^)\]]*[)\]]/gi, '').trim();
  const from = textLanguage(clean) ?? 'en';
  if (!clean || from === to) return null;
  if (clean.length > MAX_CHARS)
    throw new AppError('TRANSLATION_UNAVAILABLE', 'This text is too long to translate', 502);
  const key = `synopsis:${to}:${createHash('sha256').update(clean).digest('hex').slice(0, 32)}`;
  return cached(key, KEEP, async () => {
    if (Date.now() < restUntil)
      throw new AppError('TRANSLATION_UNAVAILABLE', 'The translation service is resting', 502);
    const paragraphs = await Promise.all(
      clean
        .split(/\n+/)
        .map(async (p) =>
          (await Promise.all(chunks(p.trim()).map((c) => translate(c, from, to)))).join(' '),
        ),
    );
    return paragraphs.join('\n\n');
  });
}

/** The synopsis of a work in the interface language, or null when it already is. */
export async function localizedSynopsis(id: string, to: string, signal?: AbortSignal) {
  const media = await mediaDetail(id, signal, true);
  if (!media.synopsis || textLanguage(media.synopsis) === to) return null;
  if (media.type === 'ANIME' && media.anilistId && tmdbConfigured()) {
    await ensureAnimeIds();
    const ids = idsOfAnilist(media.anilistId);
    // The first season and films only: TMDB describes the show, not its later parts.
    const film = ids?.tmdbMovie;
    const show = ids?.tmdb && (ids.tmdbSeason ?? 0) === 1 ? ids.tmdb : null;
    const overview = film
      ? await tmdbOverview('movie', film).catch(() => null)
      : show
        ? await tmdbOverview('tv', show).catch(() => null)
        : null;
    if (overview && textLanguage(overview) === to) return overview;
  }
  return await translatedText(media.synopsis, to);
}
