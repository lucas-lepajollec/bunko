export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { VIDEO_KINDS } from '@/domain/video-preferences';
import { z } from 'zod';
import { json, route } from '@/lib/api';
import { episodeStreams, titleStreams } from '@/lib/video-addons';
import { extensionStreams } from '@/lib/extension-catalog';

/**
 * Streams of one episode: an anime by its season's AniList id, a series by IMDb and/or TMDB id
 * + season + episode, a film by IMDb and/or TMDB id alone, or a generic catalog work by its
 * Bunko extension id (`ext:<addon>:<meta>`).
 */
export const GET = route(async (r) => {
  const q = z
    .object({
      kind: z.enum(VIDEO_KINDS).optional(),
      section: z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)
        .optional(),
      ext: z
        .string()
        .max(800)
        .regex(/^ext:[0-9a-f]{12}:[A-Za-z0-9_-]+$/)
        .optional(),
      anilist: z.coerce.number().int().positive().max(2_147_483_647).optional(),
      imdb: z
        .string()
        .regex(/^tt\d{5,10}$/)
        .optional(),
      tmdb: z.coerce.number().int().positive().max(2_147_483_647).optional(),
      season: z.coerce.number().int().min(0).max(500).optional(),
      episode: z.coerce.number().int().positive().max(5000).optional(),
      film: z.enum(['0', '1']).optional(),
      lang: z.enum(['en', 'fr', 'es', 'de', 'it']).default('en'),
      /** Only the subtitle extensions' subtitles (an episode played from a media server). */
      only: z.literal('subtitles').optional(),
    })
    .parse(Object.fromEntries(new URL(r.url).searchParams));
  const subtitlesOnly = q.only === 'subtitles';
  if (q.ext)
    return json(
      subtitlesOnly
        ? { streams: [], subtitles: [], errors: [] }
        : await extensionStreams(q.ext, q.lang, q.episode, r.signal, q.season, q.kind, q.section),
    );
  if (q.anilist && q.episode)
    return json(
      await episodeStreams(
        q.anilist,
        q.episode,
        q.lang,
        r.signal,
        q.film === '1',
        subtitlesOnly,
        q.kind,
      ),
    );
  if (q.imdb || q.tmdb)
    return json(
      await titleStreams(
        { imdb: q.imdb ?? null, tmdb: q.tmdb ?? null },
        q.season !== undefined && q.episode ? { season: q.season, episode: q.episode } : null,
        q.lang,
        r.signal,
        subtitlesOnly,
        q.kind,
      ),
    );
  return json({ streams: [], subtitles: [], errors: [] });
});
