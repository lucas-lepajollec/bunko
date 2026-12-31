import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(tmpdir(), 'bunko-season-'));
process.env.BUNKO_DATA_DIR = folder;
process.env.BUNKO_LIBRARY_DIR = path.join(folder, 'library');
process.env.BUNKO_WORKER = 'false';

const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db } = await import('@/lib/db');
const { animeSeason, animeSeasonQuery } = await import('@/lib/anime-season');
const { GET } = await import('@/app/api/planning/season/route');

const HOUR = 3600_000;
const NOW = Date.parse('2026-12-31T18:30:00Z');
const media = (id: number, extra: object = {}) => ({
  id,
  type: 'ANIME',
  title: { romaji: `Show ${id}` },
  synonyms: [],
  coverImage: {},
  genres: [],
  staff: { edges: [] },
  status: 'RELEASING',
  nextAiringEpisode: { episode: 13, airingAt: (NOW + HOUR) / 1000 },
  ...extra,
});
let calls: Record<string, unknown>[];
let refuse: boolean;
/** Two pages of works; `title` tells one load from the next. */
let title: string;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  db().exec('DELETE FROM metadata_cache');
  calls = [];
  refuse = false;
  title = 'First load';
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { variables } = JSON.parse(String(init.body));
    calls.push(variables);
    if (refuse) return new Response('{}', { status: 400 });
    const id = variables.page;
    return Response.json({
      data: {
        Page: {
          pageInfo: { hasNextPage: id < 2 },
          media: [
            media(id, {
              title: { romaji: title },
              ...(id === 2 ? { nextAiringEpisode: null } : {}),
            }),
          ],
        },
      },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => {
  db().close();
  rmSync(folder, { recursive: true, force: true });
});
const settled = (q: Parameters<typeof animeSeason>[0] = {}) =>
  vi.waitFor(async () => {
    const list = await animeSeason(q);
    expect(list.pending).toBe(false);
    return list;
  });

it('gives the whole list at once, never a part of it', async () => {
  expect(await animeSeason({})).toEqual({ items: [], pending: true });
  const list = await settled();
  expect(list.items.map((x) => [x.media.id, x.next?.episode ?? null])).toEqual([
    ['anilist:1', 13],
    ['anilist:2', null],
  ]);
  expect(calls).toMatchObject([
    { page: 1, status: 'RELEASING', adult: false },
    { page: 2, status: 'RELEASING', adult: false },
  ]);
  await animeSeason({});
  expect(calls).toHaveLength(2);
});

it('asks AniList for a season by its name and year', async () => {
  await settled({ season: 'WINTER', year: 2027 });
  expect(calls[0]).toMatchObject({ season: 'WINTER', year: 2027 });
  expect(calls[0]).not.toHaveProperty('status');
});

it('refreshes in the background, but does not show yesterday’s next episodes', async () => {
  await settled();
  title = 'Second load';
  vi.setSystemTime(NOW + HOUR);
  // Still right: shown as it is, the new list is for the next visit.
  expect(await animeSeason({})).toMatchObject({
    pending: false,
    items: [{ media: { title: 'First load' } }, {}],
  });
  await vi.waitFor(async () =>
    expect((await animeSeason({})).items[0].media.title).toBe('Second load'),
  );
  vi.setSystemTime(NOW + 24 * HOUR);
  expect(await animeSeason({})).toEqual({ items: [], pending: true });
  expect((await settled()).items).toHaveLength(2);
});

it('says when AniList refused, and keeps an old list rather than nothing', async () => {
  refuse = true;
  expect(await settled()).toMatchObject({ items: [], partial: true });
  refuse = false;
  vi.setSystemTime(NOW + 31_000);
  await animeSeason({});
  expect(await settled()).toMatchObject({ partial: false, items: [{}, {}] });
  refuse = true;
  vi.setSystemTime(NOW + 24 * HOUR);
  await animeSeason({});
  expect(await settled()).toMatchObject({ partial: true, items: [{}, {}] });
});

it('marks a season whose work is in the library, without the work’s progress', async () => {
  const { markFollowedSeasons } = await import('@/lib/anime-works');
  const { seedAnimeIds } = await import('@/lib/anime-ids');
  const { track } = await import('@/lib/db');
  const { fromAniList } = await import('@/lib/media');
  const ids = { type: 'TV', tmdb: null, tmdbSeason: null, imdb: null, mal: null, anidb: null };
  seedAnimeIds([
    { ...ids, anilist: 50, tvdb: 9, tvdbSeason: 1 },
    { ...ids, anilist: 51, tvdb: 9, tvdbSeason: 2 },
  ] as never);
  const entry = track({ media: fromAniList(media(50) as never), sources: [] } as never);
  const [second, other, sequel] = markFollowedSeasons(
    [51, 52, 53].map((id) => fromAniList(media(id) as never)),
    // Not aired yet: only its link to the second season is known.
    (i) => (i === 2 ? [51] : []),
  );
  expect(second).toMatchObject({ id: 'anilist:51', trackedId: entry.id });
  expect(second.mine ?? null).toBeNull();
  expect(other.trackedId).toBeNull();
  expect(sequel.trackedId).toBe(entry.id);
});

it('wants a season with its year', async () => {
  for (const q of [{ season: 'WINTER' }, { year: '2027' }, { season: 'AUTUMN', year: '2027' }])
    expect(animeSeasonQuery.safeParse(q).success).toBe(false);
  expect((await GET(new Request('http://localhost/api/planning/season'))).status).toBe(401);
});

it('a catalog by date keeps each season under its own date', async () => {
  const { GET: discover } = await import('@/app/api/discover/route');
  const { persistentSecret } = await import('@/lib/settings');
  const { seedAnimeIds } = await import('@/lib/anime-ids');
  const ids = { type: 'TV', tmdb: null, tmdbSeason: null, imdb: null, mal: null, anidb: null };
  seedAnimeIds([
    { ...ids, anilist: 60, tvdb: 8, tvdbSeason: 1 },
    { ...ids, anilist: 61, tvdb: 8, tvdbSeason: 2 },
  ] as never);
  vi.stubGlobal('fetch', async () =>
    Response.json({
      data: {
        Page: {
          pageInfo: { hasNextPage: false },
          media: [media(61, { startDate: { year: 2026, month: 12, day: 30 } })],
        },
      },
    }),
  );
  const items = await vi.waitFor(async () => {
    const response = await discover(
      new Request('http://localhost/api/discover?kind=anime&sort=new', {
        headers: {
          Authorization: `Bearer ${persistentSecret('access.token', 32).toString('hex')}`,
        },
      }),
    );
    const page = await response.json();
    expect(page.items).toHaveLength(1);
    return page.items;
  });
  expect(items[0]).toMatchObject({ id: 'anilist:61', startDate: '2026-12-30' });
});
