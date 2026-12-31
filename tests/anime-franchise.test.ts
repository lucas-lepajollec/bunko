import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const directory = mkdtempSync(path.join(tmpdir(), 'bunko-anime-work-'));
process.env.BUNKO_DATA_DIR = path.join(directory, 'state');
process.env.BUNKO_LIBRARY_DIR = path.join(directory, 'library');
process.env.BUNKO_WORKER = 'false';

const requests: number[][] = [];
/** A small AniList graph: two TV seasons and a film of the same show. */
const nodes: Record<number, unknown> = {
  1: node(1, 'Fixture Show', 'TV', 2020, 12, [['SEQUEL', 2, 'TV']]),
  2: node(2, 'Fixture Show Season 2', 'TV', 2022, 10, [
    ['PREQUEL', 1, 'TV'],
    ['SEQUEL', 3, 'MOVIE'],
  ]),
  3: node(3, 'Fixture Show Movie', 'MOVIE', 2023, 1, [['PREQUEL', 2, 'TV']]),
  // A follow-up series AniList keeps apart (no SEQUEL edge), like Steins;Gate 0.
  9: node(9, 'Fixture Show Zero', 'TV', 2024, 8, []),
  // Slime's shape: season 1, an OVA, then season 2 in two cours (only the OVA links them).
  40: node(40, 'Slimy', 'TV', 2018, 24, [['SEQUEL', 41, 'OVA']]),
  41: node(41, 'Slimy OVA', 'OVA', 2019, 5, [
    ['PREQUEL', 40, 'TV'],
    ['SEQUEL', 42, 'TV'],
  ]),
  42: node(42, 'Slimy 2nd Season', 'TV', 2021, 12, [['SEQUEL', 43, 'TV']]),
  43: node(43, 'Slimy 2nd Season (Cour 2)', 'TV', 2021, 12, [['PREQUEL', 42, 'TV']]),
  // The Apothecary Diaries shape: three seasons, the third in two parts (AniList entries).
  20: {
    ...node(20, 'Diaries', 'TV', 2023, 24, [['SEQUEL', 21, 'TV']]),
    // AniList files the second season's episodes under the first one too.
    streamingEpisodes: Array.from({ length: 24 }, (_, i) => ({
      title: `Episode ${25 + i} - Title ${25 + i}`,
      thumbnail: null,
    })),
  },
  21: {
    ...node(21, 'Diaries Season 2', 'TV', 2025, 24, [
      ['PREQUEL', 20, 'TV'],
      ['SEQUEL', 22, 'TV'],
    ]),
    // Crunchyroll numbers the second season from the first one (25–48).
    streamingEpisodes: Array.from({ length: 24 }, (_, i) => ({
      title: `Episode ${25 + i} - Title ${25 + i}`,
      thumbnail: null,
    })),
  },
  22: node(22, 'Diaries Season 3', 'TV', 2026, 12, [
    ['PREQUEL', 21, 'TV'],
    ['SEQUEL', 23, 'TV'],
  ]),
  23: node(23, 'Kusuriya no Hitorigoto 3rd Season Part 2', 'TV', 2027, 12, [['PREQUEL', 22, 'TV']]),
};
function node(
  id: number,
  title: string,
  format: string,
  year: number,
  episodes: number,
  relations: [string, number, string][],
) {
  return {
    id,
    type: 'ANIME',
    format,
    title: { romaji: title, english: title, native: null },
    synonyms: [],
    status: 'FINISHED',
    episodes,
    startDate: { year, month: 1, day: 1 },
    coverImage: { extraLarge: null, color: null },
    genres: [],
    relations: {
      edges: relations.map(([relationType, nid, f]) => ({
        relationType,
        node: { id: nid, type: 'ANIME', format: f },
      })),
    },
  };
}
vi.mock('@/lib/http', async (original) => ({
  ...(await original<typeof import('@/lib/http')>()),
  requestJson: async (_url: string, init: RequestInit) => {
    const { variables } = JSON.parse(String(init.body)) as {
      variables: { id?: number; ids?: number[] };
    };
    requests.push(variables.ids ?? [variables.id!]);
    if (variables.ids)
      return { data: { Page: { media: variables.ids.map((id) => nodes[id]).filter(Boolean) } } };
    return { data: { Media: nodes[variables.id!] ?? null } };
  },
}));
const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db, track, getTracked } = await import('@/lib/db');
const { emptyMedia } = await import('@/lib/media');
const works = await import('@/lib/anime-franchise');
const { normalizeAnimeWorks, followedSeasons } = await import('@/lib/anime-works');

beforeEach(() => {
  db().exec('DELETE FROM tracked_media; DELETE FROM metadata_cache; DELETE FROM work_links;');
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

it('groups the TV seasons of a show into one work, films apart', async () => {
  const work = await works.franchise(2);
  expect(work.root.anilistId).toBe(1);
  expect(work.seasons.map((s) => [s.number, s.anilistId, s.episodes])).toEqual([
    [1, 1, 12],
    [2, 2, 10],
  ]);
  expect(works.seasonRef(2)).toMatchObject({ season: 2, root: { anilistId: 1 } });
  const video = works.workVideo(work.seasons, 2, []);
  expect(video).toMatchObject({ episodes: 22, aired: 22, focus: 2 });
  expect(video.list[12].number).toBe(13);
});

it('turns a season followed on its own into its work, with absolute progress', async () => {
  const season2 = track({
    media: { ...emptyMedia('anilist:2', 'Fixture Show Season 2', 'ANIME'), anilistId: 2 },
    status: 'READING',
  });
  db().prepare('UPDATE tracked_media SET last_read=3 WHERE id=?').run(season2.id);
  await normalizeAnimeWorks();
  expect(getTracked(season2.id)).toMatchObject({ anilistId: 1, progress: { read: 15 } });
  expect(followedSeasons().get(2)).toEqual({ trackedId: season2.id, season: 2 });
});

it('merges a duplicate season into the work already followed', async () => {
  const root = track({
    media: { ...emptyMedia('anilist:1', 'Fixture Show', 'ANIME'), anilistId: 1 },
    status: 'READING',
  });
  const season2 = track({
    media: { ...emptyMedia('anilist:2', 'Fixture Show Season 2', 'ANIME'), anilistId: 2 },
    status: 'READING',
  });
  db().prepare('UPDATE tracked_media SET last_read=4 WHERE id=?').run(season2.id);
  await normalizeAnimeWorks();
  expect(getTracked(season2.id)).toBeUndefined();
  expect(getTracked(root.id)).toMatchObject({ progress: { read: 16 } });
});

it('loads the seasons the offline id map knows in one batched request', async () => {
  const { seedAnimeIds, compact, anilistFromProviders } = await import('@/lib/anime-ids');
  seedAnimeIds(
    compact([
      { anilist_id: 1, type: 'TV', tvdb_id: 500, season: { tvdb: 1 }, imdb_id: ['tt1'] },
      { anilist_id: 2, type: 'TV', tvdb_id: 500, season: { tvdb: 2 }, imdb_id: ['tt1'] },
      { anilist_id: 3, type: 'MOVIE', imdb_id: 'tt9' },
    ]),
  );
  // Jellyfin's TVDB id (any case) or IMDb id finds the first season; films stay apart.
  expect(anilistFromProviders({ tvdb: '500' })).toBe(1);
  expect(anilistFromProviders({ Imdb: 'tt1' })).toBe(1);
  expect(anilistFromProviders({ AniList: '2' })).toBe(1);
  expect(anilistFromProviders({ Imdb: 'tt9' })).toBeNull();
  requests.length = 0;
  const work = await works.franchise(1);
  expect(work.seasons).toHaveLength(2);
  expect(requests).toEqual([[1, 2]]);
});

it('joins a separate series into a work by hand, as a named part', async () => {
  const zero = track({
    media: { ...emptyMedia('anilist:9', 'Fixture Show Zero', 'ANIME'), anilistId: 9 },
    status: 'READING',
  });
  db().prepare('UPDATE tracked_media SET last_read=2 WHERE id=?').run(zero.id);
  works.setWorkLink(1, 9, true);
  const work = await works.franchise(1);
  expect(work.seasons.map((s) => [s.anilistId, s.label ?? null])).toEqual([
    [1, null],
    [2, null],
    [9, 'Fixture Show Zero'],
  ]);
  // Opening the joined series opens the work; the library entry becomes the work.
  expect((await works.franchise(9)).root.anilistId).toBe(1);
  await normalizeAnimeWorks();
  expect(getTracked(zero.id)).toMatchObject({ anilistId: 1, progress: { read: 24 } });
  works.setWorkLink(1, 9, false);
  expect((await works.franchise(1)).seasons).toHaveLength(2);
});

it('keeps a season to its own episodes and numbers a "Part 2" as its season', async () => {
  const work = await works.franchise(20);
  expect(
    work.seasons.map((s) => [
      s.number,
      s.display,
      s.part ?? null,
      s.partOffset ?? 0,
      s.list.length,
    ]),
  ).toEqual([
    [1, 1, null, 0, 24],
    [2, 2, null, 0, 24],
    [3, 3, null, 0, 12],
    [4, 3, 2, 12, 12],
  ]);
  // Continued numbering from the streaming service is brought back to the season's own.
  expect(work.seasons[1].list[0]).toMatchObject({ number: 1, title: 'Title 25' });
  // …and never lent to the first season.
  expect(work.seasons[0].list[0]).toMatchObject({ number: 1, title: null });
  expect(works.naturalEpisode(22, 5)).toEqual({ season: 3, episode: 5 });
  expect(works.naturalEpisode(23, 1)).toEqual({ season: 3, episode: 13 });
  expect(works.partNumber(['Attack on Titan Season 3 Part 2'])).toBe(2);
  expect(works.partNumber(['Kingdom 2nd Season'])).toBe(null);
});

it("takes a show's seasons from TVDB when the sequel goes through an OVA, cours as parts", async () => {
  const { seedAnimeIds, compact } = await import('@/lib/anime-ids');
  seedAnimeIds(
    compact([
      { anilist_id: 40, type: 'TV', tvdb_id: 700, season: { tvdb: 1 } },
      { anilist_id: 41, type: 'OVA', tvdb_id: 700, season: { tvdb: 0 } },
      { anilist_id: 42, type: 'TV', tvdb_id: 700, season: { tvdb: 2 } },
      { anilist_id: 43, type: 'TV', tvdb_id: 700, season: { tvdb: 2 } },
    ]),
  );
  const work = await works.franchise(40);
  expect(
    work.seasons.map((s) => [s.anilistId, s.display, s.part ?? null, s.partOffset ?? 0]),
  ).toEqual([
    [40, 1, null, 0],
    [42, 2, null, 0],
    [43, 2, 2, 12],
  ]);
});

it('rebuilds a work once an episode it announced has aired, and lists it meanwhile', async () => {
  const hour = 3600_000;
  // An airing second season: episode 6 announced for an hour ago, stored the day before.
  const airing = (next: number, at: number) => ({
    ...node(2, 'Fixture Show Season 2', 'TV', 2022, 0, [['PREQUEL', 1, 'TV']]),
    status: 'RELEASING',
    episodes: null,
    nextAiringEpisode: { episode: next, airingAt: Math.floor(at / 1000) },
  });
  const saved = nodes[2];
  try {
    nodes[2] = airing(6, Date.now() - hour);
    await works.franchise(1);
    db()
      .prepare('UPDATE metadata_cache SET updated_at=?,attempted_at=?')
      .run(Date.now() - 2 * hour, Date.now() - 2 * hour);
    const stale = works.knownFranchise(1)!;
    expect(stale.seasons[1]).toMatchObject({ aired: 5, list: { length: 5 } });
    // Shown at once: the aired episode joins the list, the next date is unknown until reloaded.
    const shown = works.rollAiring(works.workVideo(stale.seasons, 1, []));
    expect(shown.seasons![1]).toMatchObject({ aired: 6, nextEpisode: null, list: { length: 6 } });
    expect(shown).toMatchObject({ aired: 18, nextEpisode: null, list: { length: 18 } });
    // A sheet rebuilt now waits for AniList's answer, even though the work is not 12 h old.
    nodes[2] = airing(7, Date.now() + 6 * 24 * hour);
    requests.length = 0;
    const fresh = await works.franchise(1, undefined, { fresh: true });
    expect(requests.flat()).toContain(2);
    expect(fresh.seasons[1]).toMatchObject({ aired: 6, nextEpisode: { number: 7 } });
    // Reloaded after airing: not outdated again (no request on the next sheet).
    requests.length = 0;
    await works.franchise(1, undefined, { fresh: true });
    expect(requests).toEqual([]);
  } finally {
    nodes[2] = saved;
  }
});

it('still refreshes a work when one of its linked seasons is no longer served', async () => {
  const saved = nodes[2];
  try {
    // A sequel AniList lists in the relations but no longer answers for.
    nodes[2] = node(2, 'Fixture Show Season 2', 'TV', 2022, 10, [
      ['PREQUEL', 1, 'TV'],
      ['SEQUEL', 99, 'TV'],
    ]);
    const work = await works.franchise(1);
    expect(work.seasons.map((s) => s.anilistId)).toEqual([1, 2]);
  } finally {
    nodes[2] = saved;
  }
});

it('keeps OVAs and specials beside the seasons, so progress and season numbers never move', async () => {
  const parentEpisodes = Array.from({ length: 25 }, (_, i) => ({
    title: `Episode ${i + 1} - Parent episode ${i + 1}`,
    thumbnail: null,
  }));
  nodes[100] = node(100, 'Fixture Realm', 'TV', 2012, 25, [
    ['SEQUEL', 101, 'SPECIAL'],
    ['SEQUEL', 102, 'TV'],
    ['OTHER', 104, 'SPECIAL'],
  ]);
  // AniList copies the parent show's streaming episodes onto some specials.
  nodes[101] = {
    ...node(101, 'Fixture Realm: Extra Edition', 'SPECIAL', 2013, 1, [
      ['PREQUEL', 100, 'TV'],
      ['SEQUEL', 103, 'OVA'],
    ]),
    streamingEpisodes: parentEpisodes,
  };
  nodes[102] = node(102, 'Fixture Realm II', 'TV', 2014, 24, [['PREQUEL', 100, 'TV']]);
  nodes[103] = node(103, 'Fixture Realm: Second Extra', 'OVA', 2015, 2, []);
  nodes[104] = node(104, 'Unrelated Crossover', 'SPECIAL', 2015, 1, []);
  try {
    const work = await works.franchise(100);
    expect(work.seasons.map((s) => [s.anilistId, s.number])).toEqual([
      [100, 1],
      [102, 2],
    ]);
    const specials = await works.animeSpecials(work);
    expect(specials.map((s) => [s.anilistId, s.label, s.list.length])).toEqual([
      [101, 'Extra Edition', 1],
      [103, 'Second Extra', 2],
    ]);
    // Its one episode, without the parent's first title.
    expect(specials[0].list).toEqual([{ number: 1, title: null, thumbnail: null }]);
    // On its own the special stays a work of its own.
    expect((await works.franchise(101)).root.anilistId).toBe(101);
  } finally {
    for (const id of [100, 101, 102, 103, 104]) delete nodes[id];
  }
});
