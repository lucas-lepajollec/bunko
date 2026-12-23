export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { json, route } from '@/lib/api';
import { KINDS } from '@/domain/kinds';
import { feedQuery, releasesPage } from '@/lib/releases';
import { episodeReleases } from '@/lib/home';
import { extensionReleases, sectionTarget } from '@/lib/extension-catalog';
import type { LoadState, ReleasesPage } from '@/types/shared';

const DAY = 86400_000;
const WEEK = 7 * DAY;
export const GET = route(async (r) => {
  const q = feedQuery.parse(Object.fromEntries(new URL(r.url).searchParams));
  // Extension sections: only items whose own metadata carries a real date.
  if (q.kind && q.kind !== 'all' && KINDS[q.kind].releases === 'extension') {
    const to = q.cursor && !Number.isNaN(Date.parse(q.cursor)) ? new Date(q.cursor) : new Date();
    const from = new Date(to.getTime() - WEEK);
    const state: LoadState = {};
    const items = await extensionReleases(from, to, sectionTarget(q.section), undefined, state);
    return json({
      items,
      ...state,
      nextCursor: Date.now() - from.getTime() < 8 * WEEK ? from.toISOString() : null,
    } satisfies ReleasesPage);
  }
  // Series and films: TMDB episodes and film releases, plus AniList anime films for animation.
  if (q.kind && q.kind !== 'all' && KINDS[q.kind].releases === 'tmdb') {
    const to = q.cursor && !Number.isNaN(Date.parse(q.cursor)) ? new Date(q.cursor) : new Date();
    const from = new Date(to.getTime() - WEEK);
    const { tmdbReleases } = await import('@/lib/tmdb-releases');
    const state: LoadState = {};
    const [tmdb, animeFilms] = await Promise.all([
      tmdbReleases(q.kind, from, to, state),
      q.kind === 'animation'
        ? (await import('@/lib/catalog')).animeFilmReleases(from, to).catch(() => {
            state.partial = true;
            return [];
          })
        : Promise.resolve([]),
    ]);
    const items = [...animeFilms, ...tmdb].sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));
    return json({
      items,
      ...state,
      nextCursor: Date.now() - from.getTime() < 8 * WEEK ? from.toISOString() : null,
    } satisfies ReleasesPage);
  }
  if (!q.kind || q.kind === 'all' || KINDS[q.kind].releases !== 'anilist')
    return json(releasesPage(q));
  // Anime: aired episodes, seven days per page going back (8 weeks at most). Pages start on a UTC
  // day, like the cached schedule: opening the view again never asks for a new window.
  const to = q.cursor && !Number.isNaN(Date.parse(q.cursor)) ? new Date(q.cursor) : new Date();
  const from = new Date(Math.floor((to.getTime() - 1) / DAY) * DAY - 6 * DAY);
  return json({
    ...(await episodeReleases(from, to)),
    nextCursor: Date.now() - from.getTime() < 8 * WEEK ? from.toISOString() : null,
  } satisfies ReleasesPage);
});
