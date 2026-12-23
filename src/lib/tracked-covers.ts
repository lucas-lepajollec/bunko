import { storedCoverFileExists } from './stored-covers';
import { storedCover, storeCover, readStoredCover } from './stored-covers';
import type { CoverOption, TrackedMedia, UnifiedMedia } from '@/types/shared';
import { statement, getTracked, listTracked, writeVersion } from './db';
import { getSettings } from './settings';
import { tenantState } from './tenant-context';
import { matchKavita } from './kavita-index';
import { jellyfinIndex, jellyfinPresence } from './jellyfin';
import { stashConfigured } from './stash';
import { requestJson } from './http';
import { AppError, errorCode } from './errors';
import { selectedCover, syncSeriesCover } from './kavita-cover';
import { coverContext } from './cover-state';
import { sharedConcurrencyGate } from './concurrency';
import { cached, storedMetadata, saveMetadata } from './metadata-cache';
import { clearJobProgress, setJobProgress } from './job-runs';

export function storedMedia(id: number): UnifiedMedia {
  const row = statement('SELECT media_json FROM tracked_media WHERE id=?').get(id) as {
    media_json: string;
  };
  return JSON.parse(row.media_json);
}
export function localCoverOptions(t: TrackedMedia): CoverOption[] {
  const media = storedMedia(t.id);
  const options: CoverOption[] = [];
  if (t.identity === 'catalog' && media.coverUrl)
    options.push({
      origin: 'catalog',
      id: media.id,
      label: media.providers[0] ?? 'catalog',
      url: media.coverUrl,
    });
  for (const status of t.sourceStatus)
    if (status.thumbnailUrl)
      options.push({
        origin: 'source',
        id: `${status.sourceId}:${status.suwayomiMangaId}`,
        label: t.sources.find((s) => s.sourceId === status.sourceId)?.sourceName ?? status.title,
        url: status.thumbnailUrl,
      });
  const series = matchKavita(media, t.kavitaSeriesId);
  if (series)
    options.push({
      origin: 'kavita',
      id: String(series.seriesId),
      label: series.libraryName,
      url: `/api/kavita/image?seriesId=${series.seriesId}`,
    });
  // Video servers holding the work: each series (a season can be one of its own), the Stash item.
  if (t.type === 'ANIME') {
    const presence = jellyfinPresence(media, t.jellyfinLink);
    const index = presence ? jellyfinIndex() : null;
    for (const seriesId of presence
      ? [...new Set([presence.seriesId, ...(presence.seriesIds ?? [])])]
      : [])
      options.push({
        origin: 'jellyfin',
        id: seriesId,
        label: index?.byId.get(seriesId)?.name ?? presence!.name,
        url: `/api/jellyfin/image?id=${seriesId}`,
      });
    const stash = t.stashLink ?? (media.id.startsWith('stash:') ? media.id.slice(6) : null);
    if (stash && stashConfigured())
      options.push({
        origin: 'stash',
        id: stash,
        label: 'Stash',
        url: `/api/stash/image?id=${stash}`,
      });
  }
  return options;
}
export async function trackedCoverOptions(
  id: number,
  signal?: AbortSignal,
): Promise<CoverOption[]> {
  signal?.throwIfAborted();
  const t = getTracked(id);
  if (!t) throw new AppError('NOT_FOUND', 'Tracked media not found', 404);
  const options = localCoverOptions(t);
  const media = storedMedia(id);
  if (t.identity === 'catalog' && media.mangadexId) {
    try {
      const key = `dex_covers:${media.mangadexId}`;
      // Adopt the earlier durable volume cache so upgrades also work offline.
      if (!storedMetadata(key)) {
        const legacy = statement('SELECT value FROM worker_state WHERE key=?').get(key) as
          { value: string } | undefined;
        if (legacy) {
          const previous = JSON.parse(legacy.value) as { at: number; options: CoverOption[] };
          saveMetadata(key, previous.options, previous.at);
          if (storedMetadata(key)) statement('DELETE FROM worker_state WHERE key=?').run(key);
        }
      }
      const covers = await cached<CoverOption[]>(key, 24 * 3600_000, async () => {
        const url = new URL('https://api.mangadex.org/cover');
        url.searchParams.set('manga[]', media.mangadexId!);
        url.searchParams.set('limit', '20');
        url.searchParams.set('order[volume]', 'asc');
        const result = await requestJson<{
          data: { id: string; attributes: { fileName: string; volume: string | null } }[];
        }>(url, {}, 6000);
        return result.data.slice(0, 20).flatMap((c) =>
          /^[a-zA-Z0-9_.-]+$/.test(c.attributes.fileName)
            ? [
                {
                  origin: 'catalog' as const,
                  id: `mangadex:${c.id}`,
                  label: `MangaDex · ${c.attributes.volume ?? '—'}`,
                  url: `https://uploads.mangadex.org/covers/${media.mangadexId}/${c.attributes.fileName}.256.jpg`,
                },
              ]
            : [],
        );
      });
      options.push(...covers);
    } catch {
      /* Local choices remain available when no volume covers were ever cached. */
    }
  }
  return options;
}

const resolutionGate = sharedConcurrencyGate('cover-resolution', 1);
export async function syncTrackedCover(
  id: number,
  signal?: AbortSignal,
  force = false,
  refreshCover = force,
) {
  return resolutionGate(async () => {
    const t = getTracked(id);
    if (!t) return;
    // No series to send to unless the account chose to put its covers in Kavita.
    const series = getSettings().kavitaCovers
      ? matchKavita(storedMedia(id), t.kavitaSeriesId)
      : null;
    const context = coverContext(t.media.id, t.identity, t.coverChoice);
    const current = () => {
      const entry = getTracked(id);
      return entry && coverContext(entry.media.id, entry.identity, entry.coverChoice) === context;
    };
    const linked = () => {
      const entry = getTracked(id);
      return Boolean(
        entry &&
        current() &&
        matchKavita(storedMedia(id), entry.kavitaSeriesId)?.seriesId === series?.seriesId,
      );
    };
    const status = (state: 'pending' | 'synced' | 'failed', error: string | null = null) => {
      if (!series || !linked()) return;
      const saved = storedCover(id);
      // Written only when it changes, and a retry keeps saying "failed" until it succeeds: going
      // through "pending" each time made every view rebuild and every open browser refetch.
      statement(`INSERT INTO kavita_cover_status
        (tracked_id,context,hash,series_id,state,error) VALUES(?,?,?,?,?,?)
        ON CONFLICT(tracked_id) DO UPDATE SET context=excluded.context,hash=excluded.hash,
          series_id=excluded.series_id,state=excluded.state,error=excluded.error
        WHERE context IS NOT excluded.context OR hash IS NOT excluded.hash
          OR series_id IS NOT excluded.series_id
          OR (state IS NOT excluded.state AND NOT (state='failed' AND excluded.state='pending'))
          OR (state=excluded.state AND error IS NOT excluded.error)`).run(
        id,
        context,
        saved?.context === context ? saved.hash : '',
        series.seriesId,
        state,
        error,
      );
    };
    const saved = storedCover(id);
    // Already stored and nothing to send to Kavita: only make sure the file is still there,
    // without reading the image (the sweep used to read every stored cover every cycle).
    if (
      !refreshCover &&
      !force &&
      saved?.context === context &&
      (!series || t.kavitaCoverSync === false || t.kavitaCover.state === 'synced') &&
      storedCoverFileExists(saved)
    )
      return;
    let url = saved?.context === context ? saved.origin_url : (t.coverUrl ?? '');
    let cover = !refreshCover && saved?.context === context ? readStoredCover(saved) : null;
    if (!cover) {
      if (!refreshCover && saved?.context === context)
        statement('DELETE FROM stored_covers WHERE tracked_id=? AND hash=?').run(id, saved.hash);
      const manual = (
        statement('SELECT cover_url FROM tracked_media WHERE id=?').get(id) as {
          cover_url: string | null;
        }
      ).cover_url;
      const candidates = [
        ...new Set(
          (t.coverChoice === 'auto'
            ? refreshCover
              ? localCoverOptions(t).map((c) => c.url)
              : [saved?.context === context ? saved.origin_url : t.coverUrl, ...t.coverFallbacks]
            : [manual]
          ).filter((url): url is string => Boolean(url)),
        ),
      ];
      for (const candidate of candidates) {
        if (candidate.startsWith('/api/covers/')) continue;
        try {
          cover = await selectedCover(candidate, signal);
        } catch {
          signal?.throwIfAborted();
          cover = null;
        }
        if (!current()) return;
        if (cover) {
          url = candidate;
          break;
        }
      }
      if (!cover || !current()) {
        // Written only when it changes: an unchanged "no cover" must not touch the library
        // version (each write made every view rebuild and every open browser refetch).
        if (current())
          statement(
            `INSERT INTO resolved_covers(tracked_id,context,url,failures) VALUES(?,?,?,0)
             ON CONFLICT(tracked_id) DO UPDATE SET context=excluded.context,url=excluded.url,failures=0
             WHERE resolved_covers.context IS NOT excluded.context OR resolved_covers.url IS NOT excluded.url
               OR resolved_covers.failures<>0`,
          ).run(id, context, '');
        return;
      }
      const persisted = storeCover(id, context, url, cover, () => Boolean(current()));
      if (!persisted) return;
    }
    if (!cover || !series || !linked() || getTracked(id)?.kavitaCoverSync === false) return;
    if (
      !force &&
      t.kavitaCover.state === 'synced' &&
      saved?.context === context &&
      storedCover(id)?.hash === saved.hash
    )
      return;
    status('pending');
    try {
      await syncSeriesCover(
        series,
        url,
        () => Boolean(linked() && getTracked(id)?.kavitaCoverSync !== false),
        signal,
        cover,
      );
      status('synced');
    } catch (error) {
      status('failed', errorCode(error));
      throw error;
    }
  }, signal);
}
/** Last backfill pass: the library version it saw and when (see `syncTrackedCovers`). */
const backfillState = tenantState(() => ({ stamp: -1, at: 0 }));
const BACKFILL_EVERY_MS = 5 * 60_000;

/** Reset the 5-minute backfill cooldown so a manual "Covers" run executes right away. */
export function resetCoverBackfill() {
  Object.assign(backfillState(), { stamp: -1, at: 0 });
}

export async function syncTrackedCovers(parentSignal?: AbortSignal, backfillOnly = false) {
  // The worker asks on every tick: the backfill only looks again when the library changed, or
  // every few minutes for the retries that are due (their waits are minutes to a day anyway).
  if (backfillOnly) {
    const stamp = writeVersion('content');
    const last = backfillState();
    if (last.stamp === stamp && Date.now() - last.at < BACKFILL_EVERY_MS) return;
    Object.assign(last, { stamp, at: Date.now() });
  }
  const signal = AbortSignal.any([
    ...(parentSignal ? [parentSignal] : []),
    AbortSignal.timeout(60_000),
  ]);
  const context = (t: TrackedMedia) => coverContext(t.media.id, t.identity, t.coverChoice);
  const checked = new Map(
    (
      statement(
        "SELECT key,value FROM worker_state WHERE key LIKE 'tracked_cover_checked:%'",
      ).all() as { key: string; value: string }[]
    ).map((r) => {
      const previous = JSON.parse(r.value) as
        number | { at: number; context: string; tries?: number };
      return [
        Number(r.key.slice('tracked_cover_checked:'.length)),
        typeof previous === 'number'
          ? { at: previous, context: '', tries: 0 }
          : { ...previous, tries: previous.tries ?? 0 },
      ] as const;
    }),
  );
  // What a cover could come from: the catalog image, the linked Kavita series, the sources.
  const candidates = (t: TrackedMedia) =>
    JSON.stringify([t.media.coverUrl, t.kavitaSeriesId, t.sources.map((x) => x.suwayomiMangaId)]);
  const key = (t: TrackedMedia) => `${context(t)}|${candidates(t)}`;
  const hasCandidate = (t: TrackedMedia) =>
    Boolean(t.media.coverUrl || t.kavitaSeriesId !== null || t.sources.length);
  // A work with nothing to fetch a cover from waits longer each time (5 min, 10, 20… up to a
  // day) instead of being looked at every 5 minutes forever; a new image source, a Kavita link
  // or any change of the work makes it due again at once.
  const due = (t: TrackedMedia) => {
    const last = checked.get(t.id);
    if (!last || last.context !== key(t)) return true;
    // Repeated failures wait longer too (an image that keeps failing is not refetched every
    // 5 minutes forever); a new candidate resets it through the key.
    const wait = Math.min(300_000 * 2 ** last.tries, 86_400_000);
    return Date.now() - last.at >= wait;
  };
  const queue = listTracked()
    .filter(
      (t) =>
        // Full sweep: every work that has something to fetch a cover from; works with nothing
        // follow the growing wait, and so do covers Kavita refused.
        (!backfillOnly && ((hasCandidate(t) && t.kavitaCover.state !== 'failed') || due(t))) ||
        ((t.kavitaCover.state === 'pending' ||
          t.kavitaCover.state === 'failed' ||
          !t.coverUrl?.startsWith('/api/covers/')) &&
          due(t)),
    )
    .sort((a, b) => (checked.get(a.id)?.at ?? 0) - (checked.get(b.id)?.at ?? 0));
  try {
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      if (signal.aborted) return;
      setJobProgress('covers', { done: i, total: queue.length, detail: t.title });
      let refused = false;
      try {
        await syncTrackedCover(t.id, signal);
      } catch {
        // Persisted choices retry later; an interrupted pass is not a failure of the cover.
        refused = !signal.aborted;
      } finally {
        const last = checked.get(t.id);
        // A cover stored here but refused by Kavita waits longer each time too.
        const resolved = !refused && Boolean(storedCover(t.id));
        statement('INSERT OR REPLACE INTO worker_state(key,value) VALUES(?,?)').run(
          `tracked_cover_checked:${t.id}`,
          JSON.stringify({
            at: Date.now(),
            context: key(t),
            tries: resolved ? 0 : last?.context === key(t) ? last.tries + 1 : 0,
          }),
        );
      }
    }
  } finally {
    clearJobProgress('covers');
  }
}
