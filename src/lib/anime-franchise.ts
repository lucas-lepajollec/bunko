import type { AnimeSeason, UnifiedMedia, VideoDetail } from '@/types/shared';
import { AppError } from './errors';
import { tenantState } from './tenant-context';
import { requestJson } from './http';
import { aniFields, fromAniList, type AniMedia } from './media';
import { cached, saveMetadata, storedMetadata } from './metadata-cache';
import { statement } from './db';
import { ensureAnimeIds, idsOfAnilist, tvdbSeasons } from './anime-ids';
import { seasonName } from '@/domain/seasons';

/** AniList formats that make the seasons of one show (films, OVAs and specials stay apart). */
const SEASON_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);
/** Extras of a show, and how AniList links them to it (its films keep their own sheets). */
const SPECIAL_FORMATS = new Set(['SPECIAL', 'OVA']);
const SPECIAL_RELATIONS = new Set(['SEQUEL', 'PREQUEL', 'SIDE_STORY', 'SUMMARY']);
const MAX_SPECIALS = 12;
const MAX_SEASONS = 12;
const DAY = 24 * 3600_000;
/** AniList moves `nextAiringEpisode` on once an episode airs; asked again a little after. */
const AIRING_GRACE = 5 * 60_000;

/**
 * Stored before an announced episode aired, and that episode has aired since: the stored facts
 * (aired count, episode list, next episode) are behind, whatever their age.
 */
export function airedSince(airingAt: number | string | null | undefined, at: number) {
  if (airingAt === null || airingAt === undefined) return false;
  const due =
    (typeof airingAt === 'number' ? airingAt * 1000 : Date.parse(airingAt)) + AIRING_GRACE;
  return Number.isFinite(due) && at < due && Date.now() >= due;
}
const nodeBehind = (m: AniNode, at: number) => airedSince(m.nextAiringEpisode?.airingAt, at);
const workBehind = (work: Franchise, at: number) =>
  work.seasons.some((s) => airedSince(s.nextEpisode?.airingAt, at));

interface AniNode extends AniMedia {
  duration?: number | null;
  nextAiringEpisode?: { episode: number; airingAt: number } | null;
  streamingEpisodes?: { title: string | null; thumbnail: string | null }[];
  relations?: {
    edges: { relationType: string; node: { id: number; type: string; format: string | null } }[];
  };
}
export interface Franchise {
  /** First season: the work's identity (library entry, sheet). */
  root: UnifiedMedia;
  seasons: AnimeSeason[];
  /** AniList id → season number, for every season of the work. */
  index: Record<number, number>;
}

const NODE_FIELDS = `${aniFields} duration
  nextAiringEpisode { episode airingAt }
  streamingEpisodes { title thumbnail }
  relations { edges { relationType node { id type format } } }`;
/**
 * Load many seasons in a few requests (AniList pages hold 50): imports and works with many
 * seasons cost one request per 50 entries instead of one each. Already cached ids are skipped.
 */
const inflight = ((
  globalThis as typeof globalThis & {
    __bunkoNodeLoads?: Map<number, Promise<void>>;
  }
).__bunkoNodeLoads ??= new Map());
export async function prefetchNodes(ids: number[], signal?: AbortSignal) {
  const wanted = [...new Set(ids)].filter((id) => {
    const hit = storedMetadata<AniNode>(`anime-node:${id}`);
    return !hit || Date.now() - hit.at >= DAY || nodeBehind(hit.value, hit.at);
  });
  // Ids another request is already loading are awaited, not requested twice.
  const waiting = wanted.filter((id) => inflight.has(id)).map((id) => inflight.get(id)!);
  const missing = wanted.filter((id) => !inflight.has(id));
  let release!: () => void;
  const mine = new Promise<void>((resolve) => (release = resolve));
  for (const id of missing) inflight.set(id, mine);
  try {
    await loadNodes(missing, signal);
  } finally {
    for (const id of missing) inflight.delete(id);
    release();
  }
  await Promise.all(waiting);
}
async function loadNodes(missing: number[], signal?: AbortSignal) {
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const result = await requestJson<{
      data?: { Page: { media: AniNode[] } };
      errors?: unknown[];
    }>(
      'https://graphql.anilist.co',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${NODE_FIELDS} } } }`,
          variables: { ids: chunk },
        }),
        signal,
      },
      15_000,
    );
    if (!result.data?.Page || result.errors?.length)
      throw new AppError('METADATA_UNAVAILABLE', 'AniList rejected the request', 502);
    for (const m of result.data.Page.media) saveMetadata(`anime-node:${m.id}`, m);
  }
}
async function node(id: number, signal?: AbortSignal): Promise<AniNode> {
  return cached(
    `anime-node:${id}`,
    DAY,
    async () => {
      const result = await requestJson<{ data?: { Media: AniNode | null }; errors?: unknown[] }>(
        'https://graphql.anilist.co',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: `query($id: Int) { Media(id: $id) { ${NODE_FIELDS} } }`,
            variables: { id },
          }),
          signal,
        },
        8000,
      );
      if (!result.data?.Media || result.errors?.length)
        throw new AppError('METADATA_UNAVAILABLE', 'AniList rejected the request', 502);
      return result.data.Media;
    },
    { expired: nodeBehind },
  );
}

/** Episode titles/stills, aired count and next airing of one season. */
export function seasonFacts(
  m: Omit<AniNode, 'relations'>,
  number: number,
  before = 0,
): AnimeSeason {
  const next = m.nextAiringEpisode;
  const total = m.episodes ?? null;
  const aired = next ? Math.max(0, next.episode - 1) : m.status === 'FINISHED' ? total : null;
  const byNumber = new Map<number, AnimeSeason['list'][number]>();
  for (const e of m.streamingEpisodes ?? []) {
    const n = Number(e.title?.match(/(?:episode|ep\.?|épisode)\s*(\d+)/i)?.[1]);
    if (!Number.isInteger(n) || n < 1 || byNumber.has(n)) continue;
    byNumber.set(n, {
      number: n,
      title: e.title?.replace(/^.*?(?:episode|ep\.?|épisode)\s*\d+\s*[-:–]\s*/i, '') || null,
      thumbnail: e.thumbnail ?? null,
    });
  }
  // Streaming services number some later seasons from the first one (Crunchyroll's "Episode
  // 25" for a second season of 24): such numbering is the season's only when it starts right
  // after the episodes of the seasons before it (AniList sometimes files a later season's
  // episodes under the first one: those are dropped, not shown as this season's).
  const numbers = [...byNumber.keys()].sort((a, b) => a - b);
  if (total && numbers.length && numbers[numbers.length - 1] > total) {
    // A special carrying its parent show's episode list has no episode of its own in it.
    if (!SEASON_FORMATS.has(m.format ?? '')) byNumber.clear();
    const continued = before > 0 && numbers[0] === before + 1;
    const moved = new Map(byNumber);
    byNumber.clear();
    if (continued)
      for (const [k, v] of moved) byNumber.set(k - before, { ...v, number: k - before });
    else for (const [k, v] of moved) if (k <= total) byNumber.set(k, v);
  }
  const known = Math.max(total ?? 0, aired ?? 0);
  if (known) for (const k of [...byNumber.keys()]) if (k > known) byNumber.delete(k);
  const count = Math.min(2000, known || Math.max(0, ...byNumber.keys()));
  const media = fromAniList(m);
  return {
    number,
    anilistId: m.id,
    isFilm: m.format === 'MOVIE',
    coverUrl: media.coverUrl,
    bannerUrl: media.bannerUrl,
    title: media.title,
    year: media.year,
    status: m.status ?? null,
    episodes: total,
    aired,
    duration: m.duration ?? null,
    nextEpisode: next
      ? { number: next.episode, airingAt: new Date(next.airingAt * 1000).toISOString() }
      : null,
    list: Array.from(
      { length: count },
      (_, i) => byNumber.get(i + 1) ?? { number: i + 1, title: null, thumbnail: null },
    ),
  };
}
/**
 * A "Part 2" / "2nd cour" entry continues the season before it: AniList keeps it apart, the
 * people watching (and the streaming sources) call it the same season.
 */
export function partNumber(titles: (string | null | undefined)[]): number | null {
  for (const title of titles) {
    const m =
      /\bpart\s*(\d{1,2})\b/i.exec(title ?? '') ??
      /\b(\d{1,2})(?:st|nd|rd|th)\s+cour\b/i.exec(title ?? '') ??
      /第(\d{1,2})クール/.exec(title ?? '');
    if (m && Number(m[1]) >= 2) return Number(m[1]);
  }
  return null;
}
const start = (m: AniNode) => {
  const d = m.startDate;
  return (d?.year ?? 9999) * 10_000 + (d?.month ?? 12) * 100 + (d?.day ?? 31);
};
export interface SeasonRef {
  root: UnifiedMedia;
  season: number;
}

/**
 * The whole work an AniList anime belongs to: its TV seasons linked by SEQUEL/PREQUEL, oldest
 * first. A film or OVA is its own work. Cached per season (24 h) and per work (12 h).
 */
export async function franchise(
  anilistId: number,
  signal?: AbortSignal,
  options: { fresh?: boolean } = {},
): Promise<Franchise> {
  // Joined by hand to another work: that work is the franchise.
  const joined = linkedRoot(anilistId);
  if (joined && joined !== anilistId) return franchise(joined, signal, options);
  const key = `anime-franchise:v6:${anilistId}`;
  // A sheet being rebuilt waits for an outdated work (it is rebuilt in the background anyway):
  // otherwise the sheet keeps the old episodes until its own next refresh.
  const load = () =>
    cached(key, DAY / 2, () => loadFranchise(anilistId, signal), {
      expired: workBehind,
      waitForRefresh: options.fresh,
    });
  if (!options.fresh) return load();
  try {
    return await load();
  } catch (error) {
    // AniList busy: the work as last known, never a lesser sheet.
    const known = knownFranchise(anilistId);
    if (known) return known;
    throw error;
  }
}
async function loadFranchise(anilistId: number, signal?: AbortSignal): Promise<Franchise> {
  // The offline id map already knows the show's other seasons: load them all at once.
  // The offline map must be loaded first: without it a show's other seasons are unknown and
  // a one-season work would be cached for hours.
  await ensureAnimeIds();
  const known = idsOfAnilist(anilistId);
  await prefetchNodes(
    [anilistId, ...(known?.tvdb ? tvdbSeasons(known.tvdb).map((e) => e.anilist) : [])],
    signal,
  );
  const first = await node(anilistId, signal);
  const seen = new Map<number, AniNode>([[first.id, first]]);
  if (SEASON_FORMATS.has(first.format ?? '')) {
    let frontier = [first];
    while (frontier.length && seen.size < MAX_SEASONS) {
      const next = frontier
        .flatMap((current) => current.relations?.edges ?? [])
        .filter(
          (edge) =>
            ['SEQUEL', 'PREQUEL'].includes(edge.relationType) &&
            edge.node.type === 'ANIME' &&
            SEASON_FORMATS.has(edge.node.format ?? '') &&
            !seen.has(edge.node.id),
        )
        .map((edge) => edge.node.id);
      await prefetchNodes(next, signal);
      frontier = [];
      for (const id of new Set(next)) {
        if (seen.size >= MAX_SEASONS) break;
        // One season AniList no longer serves must not keep the whole work from refreshing.
        const n = await node(id, signal).catch(() => null);
        if (!n) continue;
        seen.set(n.id, n);
        frontier.push(n);
      }
    }
  }
  // The show's other seasons as TVDB (and media servers) file them: AniList's sequel chain
  // breaks where a sequel goes through an OVA or a film (a season 2 after an OVA).
  if (SEASON_FORMATS.has(first.format ?? '') && known?.tvdb) {
    const siblings = tvdbSeasons(known.tvdb)
      .filter((e) => (e.type === 'TV' || e.type === 'ONA') && !seen.has(e.anilist))
      .map((e) => e.anilist)
      .slice(0, Math.max(0, MAX_SEASONS - seen.size));
    if (siblings.length) {
      await prefetchNodes(siblings, signal);
      for (const id of siblings) {
        const n = await node(id, signal).catch(() => null);
        if (n && SEASON_FORMATS.has(n.format ?? '')) seen.set(n.id, n);
      }
    }
  }
  // Works the user joined to this one (another series, films), in airing order with the rest.
  const members = linkedMembers(anilistId).filter((id) => !seen.has(id));
  if (members.length) {
    await prefetchNodes(members, signal);
    for (const id of members) {
      const n = await node(id, signal).catch(() => null);
      if (n) seen.set(id, n);
    }
  }
  // A season or part not aired yet (announced, nothing out) is no part of the work so far:
  // it joins the sheet with its first episode (the work cache lasts 12 h).
  const ordered = [...seen.values()]
    .filter(
      (m) =>
        m.id === first.id ||
        m.status !== 'NOT_YET_RELEASED' ||
        (m.nextAiringEpisode?.episode ?? 1) > 1,
    )
    .sort((a, b) => start(a) - start(b) || a.id - b.id);
  const joinedIds = new Set(members);
  let display = 0;
  let before = 0;
  let previous: AnimeSeason | null = null;
  const seasons = ordered.map((m, i) => {
    const facts = seasonFacts(m, i + 1, before);
    before += Math.max(facts.episodes ?? 0, facts.aired ?? 0, facts.list.length);
    // Films and joined works are named, not numbered.
    if (joinedIds.has(m.id) || !SEASON_FORMATS.has(m.format ?? ''))
      return { ...facts, label: facts.title };
    const tvdbSeason = idsOfAnilist(m.id)?.tvdbSeason ?? null;
    // A part: titled so ("Part 2", "2nd cour"), or filed under the same TVDB season as the
    // season before it (TVDB keeps both cours of a season together).
    const sameSeason =
      previous !== null &&
      tvdbSeason !== null &&
      tvdbSeason >= 1 &&
      idsOfAnilist(previous.anilistId!)?.tvdbSeason === tvdbSeason;
    const titled = previous ? partNumber([m.title.romaji, m.title.english, m.title.native]) : null;
    const part = titled ?? (sameSeason ? (previous!.part ?? 1) + 1 : null);
    const season: AnimeSeason = part
      ? {
          ...facts,
          display,
          part,
          // Episodes of the earlier parts of the same season come first.
          partOffset:
            (previous!.partOffset ?? 0) +
            Math.max(previous!.episodes ?? 0, previous!.aired ?? 0, previous!.list.length),
        }
      : { ...facts, display: ++display };
    previous = season;
    return season;
  });
  const work: Franchise = {
    root: fromAniList(ordered[0]),
    seasons,
    index: Object.fromEntries(seasons.map((s) => [s.anilistId!, s.number])),
  };
  // Every season knows its work: airing episodes and old entries map back without a request.
  for (const s of seasons)
    saveMetadata(`anime-season-of:${s.anilistId}`, { root: work.root, season: s.number });
  return work;
}
/**
 * OVAs and specials of a show, oldest first. They stay out of its seasons: progress is one
 * count across the work's episodes, so a special inserted between two seasons would move what
 * is already watched (and marked on the media server). Each keeps its own sheet too.
 */
export async function animeSpecials(work: Franchise, signal?: AbortSignal): Promise<AnimeSeason[]> {
  const inWork = new Set(work.seasons.map((s) => s.anilistId));
  const root = work.root.anilistId;
  if (!root) return [];
  return cached(`anime-specials:v1:${root}`, DAY / 2, async () => {
    const found = new Map<number, AniNode>();
    const extras = (m: AniNode) =>
      (m.relations?.edges ?? [])
        .filter(
          (e) =>
            SPECIAL_RELATIONS.has(e.relationType) &&
            e.node.type === 'ANIME' &&
            SPECIAL_FORMATS.has(e.node.format ?? '') &&
            !inWork.has(e.node.id) &&
            !found.has(e.node.id) &&
            linkedRoot(e.node.id) === null,
        )
        .map((e) => e.node.id);
    const seasons = [...inWork].filter((id): id is number => id !== null);
    await prefetchNodes(seasons, signal);
    let frontier = (await Promise.all(seasons.map((id) => node(id, signal)))).filter((m) =>
      SEASON_FORMATS.has(m.format ?? ''),
    );
    // An OVA often leads to the next one: followed until nothing new shows up.
    while (frontier.length && found.size < MAX_SPECIALS) {
      const next = [...new Set(frontier.flatMap(extras))].slice(0, MAX_SPECIALS - found.size);
      await prefetchNodes(next, signal);
      frontier = [];
      for (const id of next) {
        const m = await node(id, signal);
        found.set(id, m);
        frontier.push(m);
      }
    }
    return [...found.values()]
      .filter((m) => m.status !== 'NOT_YET_RELEASED' && (!m.isAdult || work.root.adult))
      .sort((a, b) => start(a) - start(b) || a.id - b.id)
      .map((m, i) => {
        const facts = seasonFacts(m, i + 1);
        return { ...facts, label: seasonName(facts, work.root.title) ?? facts.title };
      });
  });
}
/**
 * Episodes announced in stored facts that have aired since count as aired right away: AniList
 * and the caches catch up a little later (the next episode's date comes with them).
 */
export function rollAiring(video: VideoDetail, now = Date.now()): VideoDetail {
  const roll = <S extends Pick<AnimeSeason, 'aired' | 'nextEpisode' | 'list'>>(s: S): S => {
    const next = s.nextEpisode;
    if (!next || !(Date.parse(next.airingAt) <= now)) return s;
    const aired = Math.max(s.aired ?? 0, next.number);
    const list = [...s.list];
    for (let n = list.length + 1; n <= aired; n++)
      list.push({ number: n, title: null, thumbnail: null });
    return { ...s, aired, list, nextEpisode: null };
  };
  if (!video.seasons?.length) return roll(video);
  const seasons = video.seasons.map(roll);
  if (seasons.every((s, i) => s === video.seasons![i])) return video;
  // The work's own facts (absolute numbers, aired total) follow from its seasons.
  return { ...video, ...workVideo(seasons, video.focus ?? 1, video.studios) };
}
/** The work and season of an AniList anime id, when its work was resolved before. */
export function seasonRef(anilistId: number): SeasonRef | null {
  return storedMetadata<SeasonRef>(`anime-season-of:${anilistId}`)?.value ?? null;
}
/** Work-level episode facts: absolute numbering across seasons, with the seasons kept apart. */
export function workVideo(seasons: AnimeSeason[], focus: number, studios: string[]): VideoDetail {
  const last = seasons[seasons.length - 1];
  const known = seasons.every((s) => s.episodes !== null);
  const aired = seasons.reduce(
    (sum, s) => sum + (s.aired ?? (s.status === 'FINISHED' ? (s.episodes ?? 0) : 0)),
    0,
  );
  return {
    seasons,
    focus,
    episodes: known ? seasons.reduce((sum, s) => sum + (s.episodes ?? 0), 0) : null,
    duration: last.duration ?? seasons[0].duration,
    studios,
    nextEpisode: last.nextEpisode
      ? {
          number: seasonOffset(seasons, last.number) + last.nextEpisode.number,
          airingAt: last.nextEpisode.airingAt,
        }
      : null,
    aired,
    list: seasons.flatMap((s) => {
      const offset = seasonOffset(seasons, s.number);
      return s.list.map((e) => ({ ...e, number: offset + e.number }));
    }),
  };
}
/**
 * The season and episode as people (and streaming sources) number them: the work's season
 * (a "Part 2" keeps its season's number), episodes counted from that season's start. Null
 * until the work was resolved once.
 */
export function naturalEpisode(anilistId: number, episode: number) {
  const ref = seasonRef(anilistId);
  const seasons = ref?.root.anilistId ? knownSeasons(ref.root.anilistId) : null;
  const season = seasons?.find((s) => s.anilistId === anilistId);
  if (!season?.display) return null;
  return { season: season.display, episode: (season.partOffset ?? 0) + episode };
}
/**
 * A work's seasons without their episodes' titles and stills, kept in memory while the stored
 * work is unchanged (checked by its timestamp, a few bytes): lists and counts read hundreds of
 * works per request, and decoding every work's full payload each time cost seconds.
 */
const seasonSummaries = tenantState(
  () => new Map<number, { at: number; seasons: AnimeSeason[] }>(),
);
const NO_DETAILS = { title: null, thumbnail: null } as const;
export function knownSeasons(anilistId: number): AnimeSeason[] | null {
  const row = statement('SELECT updated_at FROM metadata_cache WHERE key=?').get(
    `anime-franchise:v6:${anilistId}`,
  ) as { updated_at: number } | undefined;
  const cache = seasonSummaries();
  if (!row) {
    cache.delete(anilistId);
    return null;
  }
  const hit = cache.get(anilistId);
  if (hit?.at === row.updated_at) return hit.seasons;
  const work = knownFranchise(anilistId);
  if (!work) return null;
  const seasons = work.seasons.map((s) => ({
    ...s,
    list: s.list.map((e) => ({ number: e.number, ...NO_DETAILS })),
  }));
  if (cache.size > 5000) cache.clear();
  cache.set(anilistId, { at: row.updated_at, seasons });
  return seasons;
}
/** A work already resolved for this AniList id, without any network call. */
export function knownFranchise(anilistId: number): Franchise | null {
  return storedMetadata<Franchise>(`anime-franchise:v6:${anilistId}`)?.value ?? null;
}
/** Episodes before a season (absolute numbering across the work). */
export function seasonOffset(seasons: AnimeSeason[], number: number) {
  return seasons
    .filter((s) => s.number < number)
    .reduce((sum, s) => sum + Math.max(s.episodes ?? 0, s.aired ?? 0, s.list.length), 0);
}

/** A season as loaded by `prefetchNodes`, without any request (null when not loaded). */
export function loadedAnime(anilistId: number): UnifiedMedia | null {
  const hit = storedMetadata<AniNode>(`anime-node:${anilistId}`);
  return hit ? fromAniList(hit.value) : null;
}

/** Works joined by hand (table `work_links`, ids as `anilist:N`). */
export function linkedMembers(rootAnilistId: number): number[] {
  return (
    statement('SELECT member FROM work_links WHERE root=? ORDER BY created_at').all(
      `anilist:${rootAnilistId}`,
    ) as { member: string }[]
  )
    .map((r) => Number(r.member.slice('anilist:'.length)))
    .filter((id) => Number.isInteger(id) && id > 0);
}
export function linkedRoot(anilistId: number): number | null {
  const row = statement('SELECT root FROM work_links WHERE member=?').get(
    `anilist:${anilistId}`,
  ) as { root: string } | undefined;
  // A part of a non-AniList work (a film saga on TMDB) has no AniList root; ignore self-links.
  if (!row?.root.startsWith('anilist:')) return null;
  const id = Number(row.root.slice('anilist:'.length));
  return Number.isInteger(id) && id > 0 && id !== anilistId ? id : null;
}
/**
 * Works joined by hand across catalogs (a TMDB film saga, films into a series): any catalog
 * id joins any other. Two AniList anime keep the deeper link above (seasons merged into one
 * sheet); the rest are listed as parts of the work.
 */
export function workParts(root: string): string[] {
  return (
    statement(
      'SELECT member FROM work_links WHERE root=? AND member<>root ORDER BY created_at',
    ).all(root) as { member: string }[]
  ).map((r) => r.member);
}
/** Every hand-made link, member → root (for lists that show a work's parts under it). */
export function workPartOf(): Map<string, string> {
  const raw = new Map<string, string>();
  for (const r of statement('SELECT member, root FROM work_links WHERE member<>root').all() as {
    member: string;
    root: string;
  }[])
    raw.set(r.member, r.root);
  // Guard against accidental cycles (A → B → A): never hide every member of a cycle from lists.
  const out = new Map<string, string>();
  for (const [member, root] of raw) {
    const visited = new Set([member]);
    let cur: string | undefined = root;
    let cyclic = false;
    while (cur) {
      if (visited.has(cur)) {
        cyclic = true;
        break;
      }
      visited.add(cur);
      cur = raw.get(cur);
    }
    if (!cyclic) out.set(member, root);
  }
  return out;
}
export function setPartLink(root: string, member: string, joined: boolean) {
  if (root === member) throw new AppError('VALIDATION_ERROR', 'A work cannot contain itself', 400);
  if (joined) {
    // No chains or cycles: reparent member's children, clear any reverse/self link on root.
    statement('DELETE FROM work_links WHERE member=? AND root=?').run(root, member);
    statement('UPDATE work_links SET root=? WHERE root=?').run(root, member);
    statement('DELETE FROM work_links WHERE member=root').run();
    statement('INSERT OR REPLACE INTO work_links(member,root,created_at) VALUES(?,?,?)').run(
      member,
      root,
      new Date().toISOString(),
    );
  } else statement('DELETE FROM work_links WHERE member=? AND root=?').run(member, root);
  statement('DELETE FROM metadata_cache WHERE key IN (?,?)').run(
    `detail:${root}`,
    `detail:${member}`,
  );
}
/** Join `member` into `root` (or undo it); works are recomputed from AniList afterwards. */
export function setWorkLink(root: number, member: number, joined: boolean) {
  if (root === member) throw new AppError('VALIDATION_ERROR', 'A work cannot contain itself', 400);
  if (joined) {
    // A member cannot itself be a root (no chains or cycles): reparent children and clear any
    // reverse link before inserting.
    statement('DELETE FROM work_links WHERE member=? AND root=?').run(
      `anilist:${root}`,
      `anilist:${member}`,
    );
    statement('UPDATE work_links SET root=? WHERE root=?').run(
      `anilist:${root}`,
      `anilist:${member}`,
    );
    statement('DELETE FROM work_links WHERE member=root').run();
    statement('INSERT OR REPLACE INTO work_links(member,root,created_at) VALUES(?,?,?)').run(
      `anilist:${member}`,
      `anilist:${root}`,
      new Date().toISOString(),
    );
  } else
    statement('DELETE FROM work_links WHERE member=? AND root=?').run(
      `anilist:${member}`,
      `anilist:${root}`,
    );
  statement(
    "DELETE FROM metadata_cache WHERE key LIKE 'anime-franchise:%' OR key LIKE 'anime-season-of:%' OR key LIKE 'anime-specials:%'",
  ).run();
  // Both sheets show the new parts at once (their cached details held the old seasons).
  statement('DELETE FROM metadata_cache WHERE key IN (?,?)').run(
    `detail:anilist:${root}`,
    `detail:anilist:${member}`,
  );
}
