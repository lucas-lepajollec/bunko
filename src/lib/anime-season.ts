import { z } from 'zod';
import type { AnimeSeasonList } from '@/types/shared';
import { adultScope, includeProviderAdults, mediaVisibility } from './adult';
import { markFollowedSeasons } from './anime-works';
import { anilist, withTracking } from './catalog';
import { aniFields, fromAniList, type AniMedia } from './media';
import { cached, metadataEntry, metadataStatus } from './metadata-cache';

export const animeSeasonQuery = z
  .object({
    season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
    year: z.coerce.number().int().min(1940).max(2100).optional(),
  })
  .refine((q) => Boolean(q.season) === (q.year !== undefined), {
    message: 'A season goes with its year',
    path: ['year'],
  });

type Row = AniMedia & {
  nextAiringEpisode?: { episode: number; airingAt: number } | null;
  /** The season right before it, by AniList id. */
  before: number[];
};
type Raw = Omit<Row, 'before'> & {
  relations?: { edges: { relationType: string; node: { id: number; type: string } }[] };
};
/** A season is about a hundred entries and what is on the air under two hundred. */
const PAGES = 6;

async function load(variables: Record<string, unknown>): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 1; page <= PAGES; page++) {
    const { Page } = await anilist<{
      Page: { pageInfo: { hasNextPage: boolean }; media: Raw[] };
    }>(
      `query($page: Int, $adult: Boolean, $status: MediaStatus, $season: MediaSeason, $year: Int) {
        Page(page: $page, perPage: 50) {
          pageInfo { hasNextPage }
          media(type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA, SPECIAL], isAdult: $adult, status: $status, season: $season, seasonYear: $year, sort: POPULARITY_DESC) {
            ${aniFields} nextAiringEpisode { episode airingAt } relations { edges { relationType node { id type } } }
          }
        }
      }`,
      { ...variables, page },
    );
    for (const { relations, ...m } of Page.media)
      rows.push({
        ...m,
        before: (relations?.edges ?? [])
          .filter((e) => e.relationType === 'PREQUEL' && e.node.type === 'ANIME')
          .map((e) => e.node.id),
      });
    if (!Page.pageInfo.hasNextPage) break;
  }
  return rows;
}

const HOUR = 3600_000;
/**
 * The anime of a season, or everything on the air now (no season). Loaded whole, so that sorting
 * and filtering are instant and nothing arrives late: `pending` with no items until then, `partial`
 * when AniList refused (asked again after its cooldown).
 */
export async function animeSeason(q: z.infer<typeof animeSeasonQuery>): Promise<AnimeSeasonList> {
  // Next episodes move every day, a season's line-up much less.
  const [fresh, usable] = q.season ? [6 * HOUR, 72 * HOUR] : [HOUR / 2, 6 * HOUR];
  const variables = {
    ...(q.season ? { season: q.season, year: q.year } : { status: 'RELEASING' }),
    ...(adultScope() === 'only'
      ? { adult: true }
      : includeProviderAdults()
        ? {}
        : { adult: false }),
  };
  const key = `anime-season:v2:${JSON.stringify(variables)}`;
  const { at } = metadataEntry(key);
  const rows = await cached(key, fresh, () => load(variables), { initial: (): Row[] => [] });
  const { pending, partial } = metadataStatus(key);
  // Too old to show (yesterday's episodes as the next ones): like a first load. Otherwise the new
  // list waits for the next visit instead of moving the cards on screen.
  if (pending && (!at || Date.now() - at > usable)) return { items: [], pending: true };
  const visible = mediaVisibility();
  const media = markFollowedSeasons(withTracking(rows.map(fromAniList)), (i) => rows[i].before);
  return {
    items: media
      .map((m, i) => {
        const next = rows[i].nextAiringEpisode;
        return {
          media: m,
          next: next
            ? { episode: next.episode, airingAt: new Date(next.airingAt * 1000).toISOString() }
            : null,
        };
      })
      .filter((x) => visible(x.media)),
    pending: false,
    partial,
  };
}
