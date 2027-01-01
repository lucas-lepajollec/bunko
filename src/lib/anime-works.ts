import { listTracked, statement, untrack, writeVersion } from './db';
import { tenantState } from './tenant-context';
import type { UnifiedMedia } from '@/types/shared';
import {
  franchise,
  knownFranchise,
  knownSeasons,
  linkedRoot,
  loadedAnime,
  prefetchNodes,
  seasonOffset,
  seasonRef,
} from './anime-franchise';
import { animeIdsReady, firstSeason, idsOfAnilist } from './anime-ids';

/** AniList ids of every season of the followed anime works, mapped to the library entry. */
export function followedSeasons(): Map<number, { trackedId: number; season: number }> {
  const out = new Map<number, { trackedId: number; season: number }>();
  for (const t of listTracked()) {
    if (t.type !== 'ANIME' || !t.anilistId) continue;
    out.set(t.anilistId, { trackedId: t.id, season: 1 });
    for (const s of knownSeasons(t.anilistId) ?? [])
      if (s.anilistId) out.set(s.anilistId, { trackedId: t.id, season: s.number });
  }
  return out;
}

/**
 * Marks the seasons on their own (a season chart, a list by date) whose work is in the library.
 * Only that: the work's progress and score say nothing about a season still to come.
 */
export function markFollowedSeasons<T extends UnifiedMedia>(
  items: T[],
  /** The seasons an item follows on from: no id map knows a sequel before it airs. */
  before: (index: number) => number[] = () => [],
): T[] {
  const followed = followedSeasons();
  if (!followed.size) return items;
  animeIdsReady();
  const workOf = (id: number) =>
    followed.get(id) ?? followed.get(linkedRoot(id) ?? firstSeason(id));
  return items.map((m, i) => {
    // Films have a format of their own and are no season of anything.
    if (m.trackedId !== null || m.type !== 'ANIME' || m.format || !m.anilistId) return m;
    const work = [m.anilistId, ...before(i)].map(workOf).find(Boolean);
    return work ? { ...m, trackedId: work.trackedId } : m;
  });
}

/**
 * Library anime are whole works. An entry followed from a later season (older Bunko, imports)
 * becomes its work: progress moves to absolute episodes, and a duplicate of an already followed
 * work merges into it. A few AniList lookups per pass; cached works cost nothing.
 */
export async function normalizeAnimeWorks(signal?: AbortSignal, budget = 4) {
  // Nothing changed in the library since a pass that found every work resolved: nothing to do
  // (this runs on every worker tick; a full pass over hundreds of works is not free).
  const stamp = `${writeVersion('identities')}:${writeVersion('content')}`;
  const pass = normalizeState();
  if (pass.stamp === stamp && pass.complete) return;
  let complete = true;
  for (const t of listTracked()) {
    if (signal?.aborted) return;
    if (t.type !== 'ANIME' || !t.anilistId) continue;
    // Cheap check first: the work's first season is this entry (the usual case).
    const seasons = knownSeasons(t.anilistId);
    if (seasons && seasons[0]?.anilistId === t.anilistId) continue;
    let work = seasons ? knownFranchise(t.anilistId) : null;
    if (!work) {
      complete = false;
      if (budget-- <= 0) break;
      try {
        work = await franchise(t.anilistId, signal);
      } catch {
        break; // AniList busy: next pass.
      }
    }
    const root = work.root;
    if (!root.anilistId || root.anilistId === t.anilistId) continue;
    const season = work.index[t.anilistId] ?? seasonRef(t.anilistId)?.season ?? 1;
    const read = t.progress?.read ?? 0;
    const absolute = read > 0 ? seasonOffset(work.seasons, season) + read : 0;
    const owner = listTracked().find((x) => x.id !== t.id && x.anilistId === root.anilistId);
    if (owner) {
      if (absolute > 0)
        statement(
          'UPDATE tracked_media SET last_read=? WHERE id=? AND COALESCE(last_read,0)<?',
        ).run(absolute, owner.id, absolute);
      if (t.media.kindOverride && !owner.media.kindOverride)
        statement(
          "UPDATE tracked_media SET media_json=json_set(media_json,'$.kindOverride',?) WHERE id=?",
        ).run(t.media.kindOverride, owner.id);
      untrack(t.id);
    } else {
      statement(
        'UPDATE tracked_media SET anilist_id=?,title=?,cover_url=?,media_json=?,last_read=CASE WHEN ?>0 THEN ? ELSE last_read END WHERE id=?',
      ).run(
        root.anilistId,
        root.title,
        root.coverUrl,
        JSON.stringify({
          ...root,
          trackedId: null,
          ...(t.media.kindOverride ? { kindOverride: t.media.kindOverride } : {}),
        }),
        absolute,
        absolute,
        t.id,
      );
    }
    // The work under its own id too (airing lookups use the followed id).
    await franchise(root.anilistId, signal).catch(() => undefined);
  }
  // Recorded after the pass: its own merges changed the library, the next pass checks once more.
  if (!signal?.aborted) Object.assign(pass, { stamp, complete });
}
const normalizeState = tenantState(() => ({ stamp: '', complete: false }));

/**
 * Lists show anime works, not their seasons: a later TV season becomes its first season (the
 * work), loaded in one batched request when needed, and duplicates collapse. Films, OVAs and
 * anything the offline id map does not know stay as they are.
 */
export async function groupAnimeSeasons<T extends UnifiedMedia>(
  items: T[],
  signal?: AbortSignal,
  /** Filled with the seasons each work replaced: a page already showing one keeps its slot. */
  replaced?: Record<string, string[]>,
): Promise<(T | UnifiedMedia)[]> {
  if (!items.some((m) => m.type === 'ANIME' && m.anilistId)) return items;
  // Never wait for the id map download: until it is there, only known works regroup.
  const mapped = animeIdsReady();
  const rootOf = (m: UnifiedMedia) => {
    if (m.type !== 'ANIME' || !m.anilistId) return null;
    const joined = linkedRoot(m.anilistId);
    if (joined) return joined;
    const known = seasonRef(m.anilistId)?.root.anilistId;
    if (known) return known;
    if (!mapped) return null;
    const ids = idsOfAnilist(m.anilistId);
    if (!ids || (ids.type !== null && !['TV', 'ONA'].includes(ids.type))) return null;
    return firstSeason(m.anilistId);
  };
  const roots = items.map(rootOf);
  const missing = items
    .map((m, i) => (roots[i] && roots[i] !== m.anilistId ? roots[i]! : null))
    .filter((id): id is number => id !== null && !loadedAnime(id) && !seasonRef(id));
  // Missing first seasons load in one batch; a page waits at most 2.5 s for it.
  if (missing.length)
    await Promise.race([
      prefetchNodes(missing, signal).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  const seen = new Set<string>();
  const out: (T | UnifiedMedia)[] = [];
  items.forEach((m, i) => {
    const root = roots[i];
    let shown: T | UnifiedMedia = m;
    if (root && root !== m.anilistId) {
      const work = loadedAnime(root) ?? seasonRef(m.anilistId!)?.root ?? null;
      if (work) shown = { ...work, trackedId: null };
    }
    if (replaced && shown.id !== m.id) (replaced[shown.id] ??= []).push(m.id);
    if (seen.has(shown.id)) return;
    seen.add(shown.id);
    out.push(shown);
  });
  return out;
}
/** Same work as `anilistId` (another season of it). */
export function sameAnimeWork(a: number, b: number) {
  if (a === b) return true;
  if (linkedRoot(a) === b || linkedRoot(b) === a) return true;
  const ra = seasonRef(a)?.root.anilistId ?? firstSeason(a);
  const rb = seasonRef(b)?.root.anilistId ?? firstSeason(b);
  return ra === rb;
}
