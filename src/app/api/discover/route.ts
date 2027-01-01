export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { json, route } from '@/lib/api';
import { KINDS, isBaseSort, isDateSort, sortsOf } from '@/domain/kinds';
import { discoverQuery } from '@/lib/validation';
import { discoverAniList, progressiveDiscover, withTracking } from '@/lib/catalog';
import { deduplicate } from '@/lib/search-engine';
import { canonicalTitle } from '@/lib/media';
import type { DiscoverSort, UnifiedMedia } from '@/types/shared';
import { groupAnimeSeasons, markFollowedSeasons } from '@/lib/anime-works';
import { discoverTmdb, tmdbConfigured } from '@/lib/tmdb';
/** Two catalogs merged on one page, in the order asked for (each already follows it). */
const byOrder = (sort: DiscoverSort) => (a: UnifiedMedia, b: UnifiedMedia) => {
  const date = (m: UnifiedMedia) => m.startDate ?? String(m.year ?? '');
  switch (sort) {
    case 'new':
      return date(b).localeCompare(date(a));
    case 'old':
      return date(a).localeCompare(date(b));
    case 'score-asc':
      return (a.score ?? 0) - (b.score ?? 0);
    case 'title':
      return a.title.localeCompare(b.title);
    case 'title-desc':
      return b.title.localeCompare(a.title);
    // Popularity counts different things in each catalog.
    default:
      return 0;
  }
};
export const GET = route(async (r) => {
  const q = discoverQuery.parse(Object.fromEntries(new URL(r.url).searchParams));
  // An order this kind's catalogs cannot give (an old link): their usual one.
  if (q.sort && !sortsOf(q.kind ?? 'all').includes(q.sort)) q.sort = undefined;
  // Series and films come from TMDB (nothing without its key).
  const filters = {
    genre: q.genre,
    status: q.status,
    year: q.year,
    tags: q.tags,
    minScore: q.minScore,
  };
  if (q.kind && q.kind !== 'all' && KINDS[q.kind].catalog === 'tmdb') {
    if (!tmdbConfigured()) return json({ items: [], page: 1, hasNextPage: false });
    const page = await discoverTmdb(
      KINDS[q.kind].search === 'TV' ? 'tv' : 'movie',
      q.sort ?? 'trending',
      q.page ?? 1,
      'exclude',
      filters,
    );
    return json({ ...page, items: withTracking(page.items) });
  }
  // Animated films: anime films (AniList) and western animation films (TMDB), interleaved.
  if (q.kind && q.kind !== 'all' && KINDS[q.kind].catalog === 'anilist+tmdb') {
    const western = tmdbConfigured() && !q.genre && !q.tags?.length;
    const [anime, westernPage] = await Promise.all([
      discoverAniList({ ...q, kind: 'animation' }, r.signal).catch(() => null),
      // AniList genres and tags mean nothing to TMDB: a filter on them keeps AniList only.
      western
        ? discoverTmdb('movie', q.sort ?? 'trending', q.page ?? 1, 'only', {
            year: q.year,
            minScore: q.minScore,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const a = anime?.items ?? [];
    const w = westernPage?.items ?? [];
    const items = deduplicate(
      Array.from({ length: Math.max(a.length, w.length) }, (_, i) =>
        [a[i], w[i]].filter((m): m is UnifiedMedia => Boolean(m)),
      ).flat(),
    );
    const sort = q.sort ?? 'trending';
    if (isDateSort(sort) || !isBaseSort(sort)) items.sort(byOrder(sort));
    return json({
      items: withTracking(items),
      page: q.page ?? 1,
      hasNextPage: Boolean(anime?.hasNextPage || westernPage?.hasNextPage),
      partial: !anime || (western && !westernPage),
    });
  }
  const page = await progressiveDiscover(q, r.signal);
  // Anime are listed as works: a trending later season shows its whole work once.
  // Anime are listed as works (seasons grouped); other kinds are returned as is.
  if (q.kind && q.kind !== 'all' && KINDS[q.kind].releases !== 'anilist') return json(page);
  // By date, a season stays itself: under its work it would show a date years away from its place.
  if (isDateSort(q.sort)) return json({ ...page, items: markFollowedSeasons(page.items) });
  // Generic extension works keep their own sheet: never regrouped into an AniList work,
  // but extension entries duplicating an AniList title on the same page are omitted.
  const extension = page.items.filter((m) => m.providers.includes('extension'));
  const seasons: Record<string, string[]> = {};
  const grouped = await groupAnimeSeasons(
    page.items.filter((m) => !m.providers.includes('extension')),
    r.signal,
    seasons,
  );
  const nativeKeys = new Map<string, number | null>();
  for (const m of grouped)
    for (const raw of [m.title, ...m.altTitles]) {
      const k = canonicalTitle(raw);
      if (k && !nativeKeys.has(k)) nativeKeys.set(k, m.year);
    }
  const uniqueExtension = extension.filter((m) => {
    const k = canonicalTitle(m.title);
    if (!nativeKeys.has(k)) return true;
    const ny = nativeKeys.get(k);
    return Boolean(ny && m.year && Math.abs(ny - m.year) > 1);
  });
  return json({ ...page, items: withTracking([...grouped, ...uniqueExtension]), seasons });
});
