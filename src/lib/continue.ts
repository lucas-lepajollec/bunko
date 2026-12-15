import type {
  ContinueItem,
  ContinueMedia,
  ContinueUpdate,
  TrackedMedia,
  UnifiedMedia,
} from '@/types/shared';
import { db, listTracked, statement } from './db';
import { mediaVisibility } from './adult';
import { emptyMedia } from './media';

/**
 * "Pick up where you left off": everything started in Bunko's reader or player, followed or
 * not, any kind, plus followed works whose progress comes from elsewhere (Kavita, Jellyfin,
 * Suwayomi). One line per work, newest first, filtered by the account's 18+ preference.
 */
const KEEP = 200;

export function saveContinue(update: ContinueUpdate) {
  db().transaction(() => {
    statement(
      `INSERT INTO continue_items(media_id,media_json,kind,label,href,position,updated_at,hidden)
       VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(media_id) DO UPDATE SET media_json=excluded.media_json,
       kind=excluded.kind,label=excluded.label,href=excluded.href,position=excluded.position,
       updated_at=excluded.updated_at,hidden=0`,
    ).run(
      update.media.id,
      JSON.stringify(update.media),
      update.kind,
      update.label,
      update.href,
      update.position,
      Date.now(),
    );
    statement(
      `DELETE FROM continue_items WHERE media_id NOT IN
        (SELECT media_id FROM continue_items ORDER BY updated_at DESC LIMIT ${KEEP})`,
    ).run();
  })();
}
/** Out of the row until something new is read or watched in it. */
export function hideContinue(mediaId: string) {
  statement(
    `INSERT INTO continue_items(media_id,media_json,kind,label,href,position,updated_at,hidden)
     VALUES(?,'{}','read','','',NULL,?,1)
     ON CONFLICT(media_id) DO UPDATE SET hidden=1, updated_at=excluded.updated_at`,
  ).run(mediaId, Date.now());
}

const FINISHED_THRESHOLD = 0.98;

const media = (m: ContinueMedia): UnifiedMedia => ({
  ...emptyMedia(m.id, m.title, m.type),
  ...m,
  bannerUrl: m.bannerUrl ?? null,
});

/** Whether a reader position stopped inside a chapter/volume rather than on its last page. */
const isMidReaderPosition = (p: TrackedMedia['readerPosition']) =>
  Boolean(p && (!p.pageCount || p.page + 1 < p.pageCount));

/** A followed work has already finished at least one chapter/episode/volume and has more to go. */
function hasSuite(t: TrackedMedia): boolean {
  const read = t.progress?.read ?? 0;
  if (read <= 0) return false;
  if ((t.progress?.unread ?? 0) > 0) return true;
  if (t.progress?.released != null && t.progress.released > read) return true;
  const total =
    t.type === 'ANIME'
      ? t.media.episodes
      : t.unit === 'volume'
        ? t.media.volumes
        : t.media.chapters;
  return total != null && total > read;
}

function nextLabelOf(t: TrackedMedia): string {
  const next = Math.floor(t.progress?.read ?? 0) + 1;
  if (t.type === 'ANIME') return `ep:${next}`;
  return t.unit === 'volume' ? `vol:${next}` : `ch:${next}`;
}

/** A work's sheet (`/title/<provider>/<key>`). */
const sheetHref = (id: string) => {
  const at = id.indexOf(':');
  return `/title/${id.slice(0, at)}/${encodeURIComponent(id.slice(at + 1))}`;
};

export function continueItems(): ContinueItem[] {
  const tracked = listTracked();
  const byMedia = new Map(tracked.map((t) => [t.media.id, t]));
  const visible = mediaVisibility();
  const items = new Map<string, ContinueItem>();
  const hidden = new Map<string, number>();
  const rows = statement('SELECT * FROM continue_items ORDER BY updated_at DESC').all() as {
    media_id: string;
    media_json: string;
    kind: 'read' | 'watch';
    label: string;
    href: string;
    position: number | null;
    updated_at: number;
    hidden: number;
  }[];
  for (const r of rows) {
    if (r.hidden) {
      hidden.set(r.media_id, r.updated_at);
      continue;
    }
    const t = byMedia.get(r.media_id);
    // Finished or dropped in the library: nothing left to pick up or continue.
    if (t && (t.status === 'COMPLETED' || t.status === 'DROPPED')) continue;
    const m = t?.media ?? media(JSON.parse(r.media_json) as ContinueMedia);
    const baseMedia = summary(t ? { ...m, coverUrl: t.coverUrl ?? m.coverUrl, title: t.title } : m);
    if (r.position !== null && r.position >= FINISHED_THRESHOLD) {
      // Finished the chapter/episode/book: only offer it in "Continue" when a suite exists.
      if (t && hasSuite(t)) {
        const watch = t.type === 'ANIME';
        items.set(r.media_id, {
          media: baseMedia,
          kind: watch ? 'watch' : 'read',
          label: nextLabelOf(t),
          href: watch ? `${sheetHref(t.media.id)}?play=next` : '',
          position: null,
          stage: 'next',
          updatedAt: new Date(r.updated_at).toISOString(),
          trackedId: t.id,
          progress: t.progress ?? null,
        });
      }
      continue;
    }
    const stage = r.position === 0 ? 'next' : 'resume';
    items.set(r.media_id, {
      media: baseMedia,
      kind: r.kind,
      label: r.label,
      href: r.href,
      position: stage === 'next' ? null : r.position,
      stage,
      updatedAt: new Date(r.updated_at).toISOString(),
      trackedId: t?.id ?? null,
      progress: t?.progress ?? null,
    });
  }
  // Followed works with progress from Kavita, Jellyfin, Suwayomi, Stash or manual updates.
  for (const t of tracked) {
    if (t.status === 'COMPLETED' || t.status === 'DROPPED') continue;
    const midPos = isMidReaderPosition(t.readerPosition);
    const canContinue = hasSuite(t) && Boolean(t.lastReadAt || t.status === 'READING');
    if (!midPos && !canContinue) continue;
    const at = Math.max(
      Date.parse(t.readerPosition?.updatedAt ?? '') || 0,
      Date.parse(t.lastReadAt ?? '') || 0,
      t.status === 'READING' ? Date.parse(t.createdAt ?? '') || 0 : 0,
    );
    const hiddenAt = hidden.get(t.media.id);
    if (hiddenAt !== undefined && at <= hiddenAt) continue;
    const known = items.get(t.media.id);
    if (known && known.stage === 'resume' && Date.parse(known.updatedAt) >= at) continue;
    if (known && known.stage === 'next' && !midPos && Date.parse(known.updatedAt) >= at) continue;
    const watch = t.type === 'ANIME';
    const position = t.readerPosition;
    const baseMedia = summary({
      ...t.media,
      title: t.title,
      coverUrl: t.coverUrl ?? t.media.coverUrl,
    });
    if (midPos && position) {
      items.set(t.media.id, {
        media: baseMedia,
        kind: watch ? 'watch' : 'read',
        label:
          position.unit === 'volume'
            ? `vol:${position.volume ?? position.number ?? ''}`
            : `ch:${position.number ?? ''}`,
        href: `/read/${position.chapterId}?media=${encodeURIComponent(t.media.id)}`,
        position: position.pageCount ? (position.page + 1) / position.pageCount : null,
        stage: 'resume',
        updatedAt: new Date(at).toISOString(),
        trackedId: t.id,
        progress: t.progress ?? null,
      });
    } else if (canContinue) {
      items.set(t.media.id, {
        media: baseMedia,
        kind: watch ? 'watch' : 'read',
        label: nextLabelOf(t),
        href:
          known?.stage === 'next' && known.href
            ? known.href
            : watch
              ? `${sheetHref(t.media.id)}?play=next`
              : '',
        position: null,
        stage: 'next',
        updatedAt: new Date(at).toISOString(),
        trackedId: t.id,
        progress: t.progress ?? null,
      });
    }
  }
  return [...items.values()]
    .filter((i) => visible(media(i.media)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
function summary(m: UnifiedMedia): ContinueMedia {
  return {
    id: m.id,
    title: m.title,
    coverUrl: m.coverUrl,
    bannerUrl: m.bannerUrl ?? null,
    type: m.type,
    format: m.format,
    origin: m.origin,
    adult: m.adult,
    color: m.color,
    ...(m.kindOverride ? { kindOverride: m.kindOverride } : {}),
    ...(m.extensionSection ? { extensionSection: m.extensionSection } : {}),
  };
}
