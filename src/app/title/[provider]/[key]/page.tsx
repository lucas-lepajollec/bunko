'use client';
import { MediaDownload } from '@/components/media-download';
import { MediaLink } from '@/components/media-link';
import { LoadNotice } from '@/components/load-notice';
import { Select } from '@/components/select';
import { Languages } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { setNotice } from '@/lib/client/notices';
import useSWR, { useSWRConfig } from 'swr';
import type {
  ChapterSelection,
  ChaptersResponse,
  DownloadBatch,
  MediaDetail,
  ReadingStatus,
  TrackedMedia,
  UnifiedMedia,
} from '@/types/shared';
import { api, batchesInterval, libraryKeys, mediaHref, send, useApi } from '@/lib/client/api';
import { useSourceScan } from '@/lib/client/use-source-scan';
import { trackedFor } from '@/lib/client/tracked-entry';
import { useI18n } from '@/i18n/I18nProvider';
import { textLanguage } from '@/domain/text-language';
import { useIntegrationName } from '@/components/integration-logo';
import { rankSourceCandidates } from '@/lib/client/source-ranking';
import { Backdrop } from '@/components/backdrop';
import { SheetBackButton } from '@/components/sheet-back';
import { skipNextMove } from '@/lib/client/sheet-origin';
import { ChapterTable, missingForUnit, preferredVariant } from '@/components/chapters';
import { PosterCard, ScrollRow } from '@/components/media';
import { InfoBubble, Notice, toast } from '@/components/notify';
import { MatchesSummary, type Lane } from '@/components/matches';
import { SuwayomiNotice, useSuwayomi } from '@/components/service';
import { FavoriteButton } from '@/components/favorite';
import { RatingButton } from '@/components/rating';
import { ListsButton } from '@/components/lists';
import { workIdOf } from '@/components/matches';
import { WorkMarks } from '@/components/work-marks';
import { libraryMark } from '@/domain/library-mark';
import { seenUpTo, workProgress } from '@/domain/progress';
import { useViewState } from '@/lib/client/view-state';
import { OwnedInventory } from '@/components/owned-inventory';
import { Translations } from '@/components/translations';
import { BookShelf, bookHref, nextBook, useBooks } from '@/components/books';
import { EpisodeList } from '@/components/episodes';
import {
  Cover,
  Dot,
  Empty,
  ErrorNote,
  ProgressBar,
  SectionHeading,
  Segmented,
  Skeleton,
  Spinner,
  cx,
  errorText,
  ghostButton,
  primaryButton,
  smallButton,
  statusKey,
} from '@/components/ui';

const STATUSES: ReadingStatus[] = ['PLANNING', 'READING', 'PAUSED', 'COMPLETED', 'DROPPED'];

export default function TitlePage() {
  const { provider, key } = useParams<{ provider: string; key: string }>();
  const id = `${provider}:${decodeURIComponent(key)}`;
  const { t } = useI18n();
  const detail = useApi<MediaDetail>(`/api/media?id=${encodeURIComponent(id)}`, {
    revalidateOnMount: true,
    dedupingInterval: 1000,
    refreshInterval: (data) => (data?.pending ? 1500 : 0),
  });
  const router = useRouter();
  const root = detail.data?.workOf
    ? Number(detail.data.workOf.id.slice(8))
    : detail.data?.video?.seasons?.[0]?.anilistId;
  const otherSeason =
    provider === 'anilist' && root && String(root) !== decodeURIComponent(key) ? root : null;
  const focus = detail.data?.workOf?.season ?? detail.data?.video?.focus ?? 1;
  useEffect(() => {
    // A later season opens its whole work, on that season.
    if (!otherSeason) return;
    skipNextMove(window.location.pathname);
    router.replace(`/title/anilist/${otherSeason}?season=${focus}`);
  }, [otherSeason, router, focus]);
  if (detail.error && !detail.data)
    return (
      <main className="relative mx-auto max-w-[1760px] px-4 pt-[120px] md:px-10 md:pt-[160px]">
        <SheetBackButton />
        <Empty title={t('title.unavailable')}>
          <ErrorNote error={detail.error} />
        </Empty>
      </main>
    );
  // While moving to the whole work, never flash the season's own sheet.
  if (!detail.data || otherSeason)
    return (
      <main className="relative mx-auto flex max-w-[1760px] flex-col gap-4 px-4 pt-[300px] md:flex-row md:items-end md:gap-12 md:px-10 md:pt-[220px]">
        <SheetBackButton />
        <Skeleton className="aspect-[2/3] w-28 md:w-[250px]" />
        <div className="flex flex-1 flex-col gap-4">
          <Skeleton className="h-3 w-56" />
          <Skeleton className="h-14 w-3/4 md:h-20" />
          <Skeleton className="h-6 w-1/2" />
        </div>
      </main>
    );
  return (
    <Title
      key={id}
      onRefresh={async () => {
        try {
          await send('/api/media/refresh', 'POST', { id });
          await detail.mutate();
        } catch (e) {
          toast({ tone: 'bad', text: errorText(t, e) });
          throw e;
        }
      }}
      media={{
        ...detail.data,
        // Only the server's own "still enriching" flag: a background revalidation is not news.
        pending: !detail.error && Boolean(detail.data.pending),
        partial: detail.data.partial || Boolean(detail.error),
      }}
    />
  );
}

function Title({
  media,
  onRefresh,
}: {
  media: MediaDetail;
  /** Load the sheet's facts again (episodes just aired). */
  onRefresh: () => Promise<void>;
}) {
  const { t, n, language } = useI18n();
  const integrationName = useIntegrationName();
  const library = useApi<TrackedMedia[]>('/api/tracked');
  const batches = useApi<DownloadBatch[]>('/api/downloads/batches', {
    refreshInterval: batchesInterval,
  });
  const entry = trackedFor(library.data, media);
  // Works joined by hand into this one (films of a saga, a sequel kept apart): listed here.
  // Anime joined as seasons already show in the episodes.
  const workId = workIdOf(media);
  const parts = useApi<UnifiedMedia[]>(
    workId ? `/api/works/links?root=${encodeURIComponent(workId)}` : null,
  );
  const [tab, setTab] = useViewState<'chapters' | 'info'>('tab', 'chapters', ['chapters', 'info']);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const isComic = media.type === 'MANGA';
  // Watched rather than read. Decided by the work's type, not by its episodes: a sheet still
  // loading its episodes never shows reading buttons first.
  const isVideo = media.type === 'ANIME';
  const video = isVideo ? media.video : undefined;
  const extension = media.providers.includes('extension');
  // A film (live action or animated) is watched as a film, not browsed by TV episode — changing
  // its display/library category (`kindOverride`, e.g. filing an anime film under Animes) never
  // alters how the work itself is played or structured.
  const overrideKind = entry?.media.kindOverride ?? media.kindOverride;
  const filmSheet =
    media.format === 'MOVIE' ||
    media.format === 'ANIMATION_FILM' ||
    media.video?.ids?.kind === 'movie' ||
    media.extension?.type === 'movie';
  // Parts already rendered inside the video switcher (seasons or linked AniList films) stay
  // there; any other joined parts (e.g. TMDB film sagas, books, cross-provider links) show below.
  const seasonIds = new Set((media.video?.seasons ?? []).map((s) => s.anilistId));
  const joinedParts =
    seasonIds.size > 1
      ? (parts.data ?? []).filter((m) => !m.anilistId || !seasonIds.has(m.anilistId))
      : (parts.data ?? []);
  const seasonParam = Number(useSearchParams().get('season')) || undefined;
  const fromDetail: ChapterSelection[] = media.sources.map((s) => ({
    suwayomiMangaId: s.suwayomiMangaId,
    sourceId: s.sourceId,
    sourceName: s.sourceName,
  }));
  const stored = entry?.sources.length ? entry.sources : null;
  const needsMatch = isComic && !stored && fromDetail.length === 0 && library.data !== undefined;

  const scan = useSourceScan(media.id, {
    ready: library.data !== undefined,
    auto: needsMatch,
  });
  const { lanes, rescan } = scan;
  const settingsHref = (section?: string) =>
    `${mediaHref(media.id)}/settings${section && section !== 'general' ? `?s=${section}` : ''}`;

  const autoPicked = useMemo(
    () =>
      // Up to three confident sources: relevance, interface language, then completeness.
      (lanes ?? [])
        .filter((l) => l.candidates[0]?.score >= 0.9)
        .sort((a, b) => rankSourceCandidates(a.candidates[0], b.candidates[0], language))
        .slice(0, 3)
        .map((l) => ({
          suwayomiMangaId: l.candidates[0].suwayomiMangaId,
          sourceId: l.source.id,
          sourceName: l.source.name,
        })),
    [lanes, language],
  );
  const sourceChoice = useApi<ChapterSelection[]>(
    entry || !isComic ? null : `/api/media/source-choice?id=${encodeURIComponent(media.id)}`,
  );
  const chosen = !entry && sourceChoice.data?.length ? sourceChoice.data : null;
  const sources = stored ?? chosen ?? (fromDetail.length ? fromDetail : autoPicked);
  // Something needs a look: no source, or none could be found automatically.
  const attention = isComic && Boolean(entry) && sources.length === 0;
  const priority = sources.map((s) => s.sourceId);
  const chaptersKey =
    isComic && (sources.length || entry)
      ? [
          'chapters',
          media.id,
          JSON.stringify(sources),
          entry?.ownedAsVolumes,
          entry?.ownedVolumes?.join(','),
        ]
      : null;
  const chapters = useSWR<ChaptersResponse>(
    chaptersKey,
    () =>
      send<ChaptersResponse>('/api/manga/chapters', 'POST', {
        sources,
        mediaId: media.id,
        progressive: true,
      }),
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
      refreshInterval: (data) => (data?.pending ? 750 : 0),
      dedupingInterval: 500,
    },
  );
  const active = (batches.data ?? []).filter(
    (b) =>
      b.media.id === (entry?.media.id ?? media.id) && !['completed', 'error'].includes(b.state),
  );
  const queued = new Set(
    active.flatMap((b) => b.chapterIds.filter((cid) => !b.importedIds.includes(cid))),
  );
  const owned = new Set(chapters.data?.inKavita ?? []);
  const ownedVolumes = new Set(entry?.ownedVolumes ?? chapters.data?.ownedVolumes ?? []);
  // A work followed in volumes completes whole volumes; chapters not yet in a volume stay apart.
  const byVolume = entry?.unit === 'volume';
  const missing = missingForUnit(chapters.data?.chapters ?? [], owned, ownedVolumes, byVolume);
  const missingVolumeCount = new Set(missing.map((c) => c.volume)).size;
  const matching = scan.scanning;
  const checking =
    matching || (!chapters.data && chapters.isLoading) || Boolean(chapters.data?.pending);
  const incomplete = Boolean(
    scan.failed ||
    chapters.error ||
    chapters.data?.errors.length ||
    lanes?.some((l) => l.state === 'error'),
  );
  // Catalogs often lag behind: the real count is the highest of catalog, sources and library.
  const sourceMax = Math.max(0, ...(chapters.data?.chapters ?? []).map((c) => c.number ?? 0));
  const chapterReleased =
    Math.max(
      media.chapters ?? 0,
      sourceMax,
      entry?.progress?.released ?? 0,
      ...(chapters.data?.inKavita ?? [0]),
    ) || null;
  const baseProgress = entry?.progress ?? {
    read: null,
    owned: 0,
    released: null,
    unread: 0,
    readSource: 'none' as const,
  };
  const released = isVideo
    ? (video?.aired ?? video?.episodes ?? video?.seasons?.length ?? null)
    : entry?.unit === 'volume'
      ? (entry.progress?.released ?? media.volumes)
      : chapterReleased;
  // What is seen follows the status: a finished work shows everything out (when it was
  // finished) as read, whatever position was recorded.
  const progress = {
    ...baseProgress,
    released,
    read: entry ? seenUpTo(entry, baseProgress.read, released) : baseProgress.read,
  };
  const chapterSeen = entry
    ? seenUpTo(entry, entry.chapterRead, entry.unit === 'volume' ? null : chapterReleased)
    : null;
  const volumeSeen =
    entry && entry.unit === 'volume' ? seenUpTo(entry, entry.volumeRead, released) : null;
  // Works counted in volumes use "tome" wording for their progress.
  const vol = (key: string) => (entry?.unit === 'volume' ? `${key}Vol` : key);
  // Books and novels: their files in the library, read in Bunko's book reader.
  const isText = media.type === 'NOVEL';
  const bookId = entry?.media.id ?? media.id;
  const books = useBooks(bookId, isText && Boolean(media.kavita));
  // Built-in reader: resume where the reader stopped, else the first unread chapter.
  const readTarget = (() => {
    if (isText) {
      const book = books.data ? nextBook(books.data) : null;
      if (!book) return null;
      const started = book.progress && book.progress.fraction < 0.995;
      return {
        href: bookHref(bookId, book.key),
        label: started
          ? t('books.resume', { percent: n(Math.round(book.progress!.fraction * 100)) })
          : book.volume !== null
            ? t('title.readVolume', { n: n(book.volume) })
            : t('books.read'),
      };
    }
    const list = chapters.data?.chapters ?? [];
    const mediaId = encodeURIComponent(entry?.media.id ?? media.id);
    const pos = entry?.readerPosition;
    const retypedPosition = entry?.ownedAsVolumes && pos?.number != null && !owned.has(pos.number);
    const unavailableVolumePosition =
      pos?.chapterId && pos.chapterId < 0 && pos.number === null && !ownedVolumes.size;
    if (pos && !retypedPosition && !unavailableVolumePosition)
      return {
        href: `/read/${pos.chapterId}?media=${mediaId}`,
        label: pos.number !== null ? t('title.resumeAt', { n: n(pos.number) }) : t('title.resume'),
      };
    if (isComic && entry?.unit === 'volume') {
      const volume = [...ownedVolumes]
        .sort((a, b) => a - b)
        .find((v) => progress.read === null || v > progress.read);
      if (volume !== undefined)
        return {
          href: `/read/local-volume-${volume}?media=${mediaId}`,
          label: t('title.readVolume', { n: n(volume) }),
        };
    }
    const firstUnread = [...list]
      .filter((c) => c.number !== null && (chapterSeen == null || c.number > chapterSeen))
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0))[0];
    const v = firstUnread && preferredVariant(firstUnread, priority, choice[firstUnread.key]);
    if (firstUnread?.number != null && owned.has(firstUnread.number))
      return {
        href: `/read/local-${firstUnread.number}?media=${mediaId}`,
        label: t('title.readFrom', { n: n(firstUnread.number) }),
      };
    return v
      ? {
          href: `/read/${v.id}?media=${mediaId}`,
          label: t('title.readFrom', { n: n(firstUnread.number ?? 0) }),
        }
      : null;
  })();

  async function setStatus(value: ReadingStatus | 'NONE') {
    // A followed work shows its new status at once; the library is read again afterwards.
    if (entry && value !== 'NONE')
      void library.mutate(
        (list) => list?.map((x) => (x.id === entry.id ? { ...x, status: value } : x)),
        { revalidate: false },
      );
    try {
      if (value === 'NONE') {
        if (entry) await send('/api/tracked', 'DELETE', { id: entry.id });
      } else if (entry) await send('/api/tracked', 'PATCH', { id: entry.id, status: value });
      else await send('/api/tracked', 'POST', { media, status: value, sources });
    } catch (e) {
      toast({ tone: 'bad', text: errorText(t, e) });
    }
    void library.mutate();
  }
  // Marks show at once; the saves go out one after another in the order of the taps, and the
  // library is read again once they are all done.
  const watchQueue = useRef<Promise<unknown>>(Promise.resolve());
  const watchPending = useRef(0);
  function setWatched(watched: number | null) {
    // Not followed yet: the first watched mark follows the work, then keeps the mark.
    if (!entry) {
      if (watched === null) return;
      watchPending.current++;
      watchQueue.current = watchQueue.current
        .then(async () => {
          const added = await send<TrackedMedia>('/api/tracked', 'POST', {
            media,
            status: 'READING',
            sources,
          });
          await send('/api/tracked', 'PATCH', { id: added.id, read: watched });
        })
        .catch((e) => toast({ tone: 'bad', text: errorText(t, e) }))
        .finally(() => {
          if (--watchPending.current === 0) void library.mutate();
        });
      return;
    }
    const id = entry.id;
    void library.mutate(
      (list) =>
        list?.map((x) =>
          x.id === id
            ? {
                ...x,
                // Same rule as the server: unmarking part of a finished work means watching it
                // again (the library re-read confirms an automatic "finished").
                status:
                  x.status === 'COMPLETED' && watched !== null && watched < workProgress(x).seen
                    ? 'READING'
                    : x.status === 'PLANNING' && watched
                      ? 'READING'
                      : x.status,
                progress: { ...x.progress, read: watched },
              }
            : x,
        ),
      { revalidate: false },
    );
    watchPending.current++;
    watchQueue.current = watchQueue.current
      .then(() => send('/api/tracked', 'PATCH', { id, read: watched }))
      .catch((e) => toast({ tone: 'bad', text: errorText(t, e) }))
      .finally(() => {
        if (--watchPending.current === 0) void library.mutate();
      });
  }
  const missingKeys = new Set(
    missingForUnit(chapters.data?.chapters ?? [], owned, ownedVolumes, false).map((c) => c.key),
  );
  async function download(keys: string[]) {
    const list = chapters.data?.chapters ?? [];
    const wanted = new Set(keys);
    const ids = list
      .filter((c) => wanted.has(c.key) && missingKeys.has(c.key))
      .map((c) => preferredVariant(c, priority, choice[c.key])?.id)
      .filter((v): v is number => typeof v === 'number' && !queued.has(v));
    if (!ids.length) {
      // Everything selected is already owned or queued: say so instead of doing nothing.
      toast({ tone: 'ok', text: t('title.nothingToQueue') });
      setSelected(new Set());
      return;
    }
    setBusy(true);
    try {
      if (!entry) await send('/api/tracked', 'POST', { media, status: 'READING', sources });
      for (let i = 0; i < ids.length; i += 500)
        await send('/api/downloads/enqueue', 'POST', { chapterIds: ids.slice(i, i + 500), media });
      setSelected(new Set());
      toast({
        tone: 'ok',
        text: t('title.queued', { count: ids.length }),
        link: { href: '/downloads', label: t('title.seeDownloads') },
      });
    } catch (e) {
      toast({ tone: 'bad', text: errorText(t, e) });
    } finally {
      // Earlier chunks may already be queued even when a later one failed.
      await Promise.all([batches.mutate(), library.mutate()]).catch(() => undefined);
      setBusy(false);
    }
  }

  const nativeFormat =
    media.extensionSection?.name ??
    (media.format ? t(`format.${media.format}`) : t(`type.${media.type}`));
  const overrideLabel = overrideKind ? t(`kind.${overrideKind}`) : null;
  const facts = [
    [
      t('title.facts.format'),
      [
        overrideLabel,
        nativeFormat !== overrideLabel ? nativeFormat : null,
        media.origin && t(`origin.${media.origin}`) !== `origin.${media.origin}`
          ? t(`origin.${media.origin}`)
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    video
      ? [
          t('episodes.facts.airing'),
          [
            media.status ? t(`status.${statusKey(media.status)}`) : null,
            video.episodes && !filmSheet ? t('episodes.count', { n: n(video.episodes) }) : null,
            video.duration ? t('episodes.duration', { n: n(video.duration) }) : null,
          ]
            .filter(Boolean)
            .join(' · '),
        ]
      : [
          t('title.facts.publication'),
          [
            media.status ? t(`status.${statusKey(media.status)}`) : null,
            chapterReleased ? t('title.chaptersCount', { count: n(chapterReleased) }) : null,
            media.volumes ? t('title.volumesCount', { count: n(media.volumes) }) : null,
          ]
            .filter(Boolean)
            .join(' · '),
        ],
    ...(video?.studios.length ? [[t('episodes.facts.studio'), video.studios.join(', ')]] : []),
    // Series and films: who made it and who is in it (TMDB credits).
    ...(media.credits
      ? [
          [
            media.format === 'SERIES' ? t('title.creator') : t('title.director'),
            media.authors.slice(0, 3).join(', '),
          ],
          [t('title.cast'), media.credits.cast.slice(0, 6).join(', ')],
        ]
      : [[t('title.facts.authors'), media.authors.slice(0, 3).join(', ')]]),
    [
      t('title.facts.genres'),
      media.genres
        .slice(0, 4)
        .map((g) => (t(`genre.${g}`) === `genre.${g}` ? g : t(`genre.${g}`)))
        .join(', '),
    ],
    [t('title.facts.score'), media.score !== null ? `${media.score} %` : ''],
    [
      t('title.facts.altTitles'),
      media.altTitles
        .filter((a) => a !== media.title)
        .slice(0, 2)
        .join(' · '),
    ],
  ].filter(([, v]) => v);

  const settingsLink = (
    <Link
      href={settingsHref(attention ? 'sources' : undefined)}
      className={cx(ghostButton, 'w-full gap-2.5 bg-transparent ring-1 ring-white/25')}
    >
      <GearIcon />
      {t('settings.work.open')}
      {attention && <Dot tone="warn" />}
    </Link>
  );
  const details = (
    <>
      <dl className="flex flex-col text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="border-line flex justify-between gap-4 border-b py-2.5">
            <dt className="text-muted shrink-0">{k}</dt>
            <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      {media.synopsis && <Synopsis key={media.id} id={media.id} original={media.synopsis} />}
      {isComic && (
        <div className="flex flex-col gap-4">
          <MatchesSummary entry={entry} media={media} sources={sources} href={settingsHref} />
        </div>
      )}
      {settingsLink}
    </>
  );

  const coverArt = (
    <span className="relative mx-auto block w-full max-w-[300px]">
      <Cover
        src={entry?.coverUrl ?? media.coverUrl}
        fallbacks={entry?.coverFallbacks}
        priority
        alt={media.title}
      />
      <WorkMarks
        mark={entry ? libraryMark(entry) : null}
        inLibrary={Boolean(entry)}
        owned={Boolean(media.kavita)}
        video={media.type === 'ANIME'}
        size="md"
      />
    </span>
  );
  const mobileCover = (
    <span className="relative block w-24 shrink-0 md:hidden">
      <Cover src={entry?.coverUrl ?? media.coverUrl} fallbacks={entry?.coverFallbacks} alt="" />
      <WorkMarks
        mark={entry ? libraryMark(entry) : null}
        owned={Boolean(media.kavita)}
        video={media.type === 'ANIME'}
      />
    </span>
  );
  const titleBlock = (
    <div className="flex min-w-0 flex-col gap-2 md:gap-4">
      <Kicker media={media} overrideKind={overrideKind} />
      <WorkTitle title={media.title} />
    </div>
  );
  const actions = (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="flex gap-2 self-start sm:self-auto">
        <FavoriteButton media={media} entry={entry} />
        <RatingButton media={media} entry={entry} />
        <ListsButton media={media} entry={entry} />
      </div>
      {isComic && (
        <button
          type="button"
          disabled={busy || missing.length === 0}
          onClick={() => download(missing.map((c) => c.key))}
          className={primaryButton}
        >
          {missing.length
            ? // Nothing owned yet: "Download"; some of it: "Complete".
              owned.size === 0 && ownedVolumes.size === 0
              ? byVolume
                ? t('title.downloadSeriesVol', { count: missingVolumeCount })
                : t('title.downloadSeries', { count: missing.length })
              : byVolume
                ? t('title.completeSeriesVol', { count: missingVolumeCount })
                : t('title.completeSeries', { count: missing.length })
            : checking || (!chapters.data && sources.length > 0)
              ? t('title.loadingChapters')
              : incomplete
                ? t('chapters.partialLabel')
                : sources.length && chapters.data?.chapters.length
                  ? t('title.complete')
                  : t('title.noSource')}
        </button>
      )}
      {isVideo &&
        media.openIn?.map((o) => (
          <a
            key={o.integration}
            href={o.url}
            target="_blank"
            rel="noreferrer"
            className={cx(ghostButton, 'gap-2')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M7 4v16l13-8Z" />
            </svg>
            {t('integration.openIn', {
              name: integrationName(o.integration as 'jellyfin' | 'kavita' | 'stash'),
            })}
          </a>
        ))}
      {isVideo && <MediaDownload media={media} />}
      <Select
        label={t(isVideo ? 'title.readingStatus.video' : 'title.readingStatus')}
        value={entry?.status ?? 'NONE'}
        onChange={(v) => setStatus(v as ReadingStatus | 'NONE')}
        options={[
          { value: 'NONE', label: t('title.notInLibrary') },
          ...STATUSES.map((x) => ({
            value: x,
            label: t(isVideo ? `watchStatus.${x}` : `status.${x}`),
          })),
        ]}
        size="lg"
        className="h-12 justify-center gap-3 bg-white/[0.14] px-5 sm:justify-between"
      />
      <ReadButton
        bunko={isVideo ? null : readTarget}
        kavita={
          media.kavita?.url
            ? {
                href: media.kavita.url,
                label: t('kavita.read', { n: media.kavita.chapters }),
              }
            : null
        }
      />
    </div>
  );
  const multiFilmSheet = filmSheet && (video?.seasons?.length ?? 0) > 1;
  const progressBlock = entry && (!filmSheet || multiFilmSheet) && (
    <div className="flex max-w-[560px] flex-col gap-2">
      <ProgressBar progress={progress} className="h-1.5" />
      <span className="text-mid flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
        <span>
          {multiFilmSheet
            ? t('library.watchedOf', {
                n: progress.read !== null ? n(progress.read) : '—',
                total: released !== null ? n(released) : '—',
              })
            : t(isVideo ? 'episodes.watchedCount' : vol('title.read'), {
                n: progress.read !== null ? n(progress.read) : '—',
              })}
        </span>
        {!isVideo && <OwnedInventory entry={entry} />}
        {isVideo && media.jellyfin && (
          <span>{t('jellyfin.owned', { n: n(media.jellyfin.ownedCount) })}</span>
        )}
        {media.kavita && <KavitaRefresh trackedId={entry.id} />}
        {!multiFilmSheet && (
          <span>
            {isVideo
              ? t('episodes.airedCount', {
                  n: video && video.aired !== null ? n(video.aired) : '—',
                })
              : t(vol('title.released'), {
                  n: progress.released !== null ? n(progress.released) : '—',
                })}
          </span>
        )}
        {!isVideo && (
          <InfoBubble label={t('title.progressInfo')}>
            {progress.readSource === 'suwayomi'
              ? t('title.readFromSuwayomi')
              : progress.readSource === 'kavita'
                ? t('title.readFromKavita')
                : t('title.readUnknown')}
          </InfoBubble>
        )}
      </span>
    </div>
  );
  const body = (
    <>
      {/* A fixed slot: the notice comes and goes without moving the page. */}
      <div className="min-h-5">
        <LoadNotice
          quiet
          pending={media.pending || checking || (!library.data && library.isLoading)}
          partial={media.partial || incomplete}
        />
      </div>
      <div className="mt-2 md:hidden">
        <Segmented
          value={tab}
          onChange={setTab}
          label={t('title.sections')}
          items={[
            {
              id: 'chapters',
              label: isVideo
                ? t('episodes.title')
                : isComic
                  ? t('title.tab.chapters')
                  : t('title.tab.reading'),
            },
            { id: 'info', label: t('title.tab.info') },
          ]}
        />
      </div>
      <div className={cx('flex-col gap-7 md:hidden', tab === 'info' ? 'flex' : 'hidden')}>
        {details}
      </div>

      <section
        aria-labelledby="toc"
        className={cx(
          'min-w-0 flex-col gap-4 md:mt-6',
          tab === 'chapters' ? 'flex' : 'hidden md:flex',
        )}
      >
        {video ? (
          <>
            <SectionHeading
              id="toc"
              num={1}
              title={filmSheet ? t('episodes.watchTitle') : t('episodes.title')}
            />
            <EpisodeList
              film={filmSheet}
              title={media.title}
              media={{
                id: media.id,
                title: entry?.title ?? media.title,
                coverUrl: entry?.coverUrl ?? media.coverUrl,
                bannerUrl: media.bannerUrl,
                type: media.type,
                format: media.format,
                origin: media.origin,
                adult: Boolean(media.adult),
                color: media.color,
                ...(media.kindOverride ? { kindOverride: media.kindOverride } : {}),
                ...(media.extensionSection ? { extensionSection: media.extensionSection } : {}),
              }}
              artwork={media.bannerUrl ?? media.coverUrl}
              anilistId={media.anilistId}
              video={seasonParam ? { ...video, focus: seasonParam } : video}
              jellyfin={media.jellyfin}
              extras={media.jellyfinExtras}
              stash={Boolean(media.stash)}
              entry={entry}
              busy={false}
              onWatched={(w) => void setWatched(w)}
              onRefresh={extension || filmSheet ? undefined : onRefresh}
              refreshing={media.pending}
            />
          </>
        ) : isComic ? (
          <>
            <SectionHeading
              id="toc"
              num={1}
              title={t('chapters.title')}
              aside={
                chapters.data ? (
                  <span className="inline-flex items-center gap-2">
                    {t('chapters.aside', {
                      count: n(chapters.data.chapters.length),
                      sources: sources.length,
                    })}
                    {chapters.data.errors.length > 0 && (
                      <InfoBubble tone="warn" label={t('chapters.partialLabel')}>
                        {t('chapters.partial', { count: chapters.data.errors.length })}
                      </InfoBubble>
                    )}
                  </span>
                ) : undefined
              }
            />
            {entry && !sources.length && (
              <NoSource
                lanes={lanes}
                started={scan.started}
                background={entry.sourceMatch === 'queued' || entry.sourceMatch === 'searching'}
                onSearch={() => rescan()}
                href={settingsHref('sources')}
              />
            )}
            {!sources.length && !entry ? (
              scan.failed ? (
                <Notice
                  title={t('loading.partial')}
                  action={
                    <button type="button" className={smallButton} onClick={() => rescan()}>
                      {t('common.retry')}
                    </button>
                  }
                />
              ) : (
                <NoSource
                  lanes={lanes}
                  started={scan.started}
                  onSearch={() => rescan()}
                  href={settingsHref('sources')}
                />
              )
            ) : chapters.error && !chapters.data ? (
              <Notice
                tone="bad"
                title={t('chapters.loadFailed')}
                action={
                  <button type="button" onClick={() => chapters.mutate()} className={smallButton}>
                    {t('common.retry')}
                  </button>
                }
              >
                {errorText(t, chapters.error)}
              </Notice>
            ) : !chapters.data ? (
              <div className="flex flex-col gap-2">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-11" />
                ))}
              </div>
            ) : (
              <ChapterTable
                key={media.id}
                pending={checking}
                ownedVolumes={ownedVolumes}
                mediaId={entry?.media.id ?? media.id}
                byVolume={byVolume}
                chapters={chapters.data.chapters}
                priority={priority}
                read={chapterSeen || (entry?.chapterRead ?? null)}
                volumeRead={volumeSeen ?? entry?.volumeRead ?? null}
                selected={selected}
                setSelected={setSelected}
                choice={choice}
                setChoice={(k, v) => setChoice((c) => ({ ...c, [k]: v }))}
                queued={queued}
                owned={owned}
              />
            )}
          </>
        ) : media.type === 'ANIME' ? (
          // Episodes arrive with the full sheet (a later season also moves to its work).
          <div className="flex flex-col gap-3" aria-busy>
            <SectionHeading id="toc" num={1} title={t('episodes.title')} />
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <BookShelf mediaId={bookId} owned={Boolean(media.kavita)} />
            {entry && <Translations entry={entry} owned={Boolean(media.kavita)} />}
          </div>
        )}
      </section>
    </>
  );

  return (
    <main className="relative" style={{ ['--accent' as string]: media.color ?? '#9fb6ff' }}>
      <Backdrop
        // Only the catalog work's own banner; none when detached, hidden, or missing.
        image={
          entry?.identity === 'off-catalog' || entry?.backdrop === 'hidden' ? null : media.bannerUrl
        }
        color={media.color ?? '#7aa2ff'}
        ambient={entry?.coverUrl ?? media.coverUrl}
        className="h-[440px] md:h-[720px]"
      />
      <div className="relative mx-auto grid max-w-[1760px] gap-6 px-4 pt-[110px] pb-16 md:grid-cols-[280px_minmax(0,1fr)] md:gap-12 md:px-10 md:pt-[150px] lg:grid-cols-[300px_minmax(0,1fr)] xl:gap-16">
        <SheetBackButton />
        {/* Left: cover, then everything about the work. */}
        <aside className="hidden flex-col gap-7 self-start md:flex">
          {coverArt}
          {details}
        </aside>

        {/* Right: title, actions, chapters. */}
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex items-end gap-4 md:block">
            {mobileCover}
            {titleBlock}
          </div>
          {actions}
          {progressBlock}
          {body}
        </div>
      </div>

      {entry &&
        !media.relations.length &&
        !media.recommendations.length &&
        (entry.identity === 'off-catalog' || media.providers.every((p) => p === 'kavita')) && (
          // Same width and margins as the sheet's other sections.
          <section className="relative mx-auto w-full max-w-[1760px] px-4 pb-16 md:px-10">
            <Notice
              title={entry.keptOffCatalog ? t('title.ownWorkTitle') : t('title.offCatalogTitle')}
              action={
                <Link href={settingsHref('catalog')} className={smallButton}>
                  {t('title.offCatalogAction')}
                </Link>
              }
            >
              {entry.keptOffCatalog ? t('title.ownWorkBody') : t('title.offCatalogBody')}
            </Notice>
          </section>
        )}
      {joinedParts.length > 0 && (
        <section className="relative mx-auto flex max-w-[1760px] flex-col gap-5 px-4 pb-12 md:px-10">
          <SectionHeading num={2} title={t('works.title')} />
          <ScrollRow label={t('works.title')}>
            {joinedParts.map((m) => (
              <PosterCard key={m.id} media={m} className="w-28 shrink-0 md:w-[164px]" />
            ))}
          </ScrollRow>
        </section>
      )}
      {media.relations.length > 0 && (
        <section className="relative mx-auto flex max-w-[1760px] flex-col gap-5 px-4 pb-12 md:px-10">
          <SectionHeading num={joinedParts.length ? 3 : 2} title={t('title.universe')} />
          <ScrollRow label={t('title.universe')}>
            {media.relations.map((r) => (
              <MediaLink
                key={r.media.id}
                media={r.media}
                className="flex w-[300px] shrink-0 items-center gap-4 rounded-2xl bg-white/[0.04] p-3 hover:bg-white/[0.07]"
              >
                <span className="relative block w-[64px] shrink-0">
                  <Cover src={r.media.coverUrl} />
                  <WorkMarks
                    mark={r.media.mine}
                    owned={Boolean(r.media.kavita)}
                    video={r.media.type === 'ANIME'}
                    progressCorner={false}
                  />
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="line-clamp-2 font-semibold">{r.media.title}</span>
                  <span className="text-muted font-serif text-[17px] italic">
                    {t(`relation.${r.relation}`) === `relation.${r.relation}`
                      ? t('relation.OTHER')
                      : t(`relation.${r.relation}`)}
                    {r.media.format ? ` · ${t(`format.${r.media.format}`)}` : ''}
                  </span>
                </span>
              </MediaLink>
            ))}
          </ScrollRow>
        </section>
      )}
      {media.recommendations.length > 0 && (
        <section className="relative mx-auto flex max-w-[1760px] flex-col gap-5 px-4 pb-20 md:px-10">
          <SectionHeading
            num={2 + Number(joinedParts.length > 0) + Number(media.relations.length > 0)}
            title={t('title.recommendations')}
            aside={t(isVideo ? 'title.recommendationsAside.video' : 'title.recommendationsAside')}
          />
          <Recommendations key={media.id} id={media.id} first={media.recommendations} />
        </section>
      )}

      {selected.size > 0 && (
        <div className="bg-fg text-bg fixed inset-x-3 bottom-24 z-30 mx-auto flex max-w-[760px] items-center gap-3 rounded-full py-2 pr-2 pl-5 shadow-[0_20px_40px_rgba(0,0,0,0.5)] md:bottom-6">
          <span className="font-semibold">{t('title.selected', { count: selected.size })}</span>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="text-faint text-sm underline"
          >
            {t('common.clear')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => download([...selected])}
            className="bg-bg text-fg ml-auto h-11 rounded-full px-6 font-semibold disabled:opacity-50"
          >
            {busy ? t('common.working') : t('title.download')}
          </button>
        </div>
      )}
    </main>
  );
}

function WorkTitle({ title }: { title: string }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const el = heading.current;
    if (!el || open) return;
    const observer = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, title]);
  return (
    <div className="min-w-0">
      <h1
        ref={heading}
        title={title}
        className={cx(
          'sheet-title font-display leading-[1.08] font-extrabold tracking-[-0.035em] [overflow-wrap:anywhere]',
          title.length > 55
            ? 'text-[24px] md:text-[36px] xl:text-[52px]'
            : 'text-[32px] md:text-[56px] xl:text-[80px]',
          !open && 'line-clamp-3',
        )}
      >
        {title}
      </h1>
      {(clipped || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="text-mid mt-1 py-1 text-sm underline underline-offset-4"
        >
          {open ? t('common.less') : t('common.readMore')}
        </button>
      )}
    </div>
  );
}

function Kicker({
  media,
  overrideKind,
}: {
  media: MediaDetail;
  overrideKind?: UnifiedMedia['kindOverride'];
}) {
  const { t } = useI18n();
  const nativeFormat =
    media.extensionSection?.name ??
    (media.format ? t(`format.${media.format}`) : t(`type.${media.type}`));
  const overrideLabel = overrideKind ? t(`kind.${overrideKind}`) : null;
  const parts = [
    overrideLabel,
    nativeFormat !== overrideLabel ? nativeFormat : null,
    media.origin && t(`origin.${media.origin}`) !== `origin.${media.origin}`
      ? t(`origin.${media.origin}`)
      : null,
    media.year,
    media.status ? t(`status.${statusKey(media.status)}`) : null,
  ].filter(Boolean);
  return (
    <div className="text-soft flex items-center gap-3 text-[10px] tracking-[0.16em] uppercase md:text-xs">
      <span
        className="hidden h-[3px] w-6 rounded-full md:block"
        style={{ background: 'var(--accent)' }}
      />
      {parts.join(' · ')}
    </div>
  );
}

/** Eight at first; "Show more" opens the rest, then asks the catalog for further pages. */
const RECOMMENDED = 8;
function Recommendations({ id, first }: { id: string; first: UnifiedMedia[] }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(RECOMMENDED);
  const [extra, setExtra] = useState<UnifiedMedia[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(true);
  const [busy, setBusy] = useState(false);
  const all = [...new Map([...first, ...extra].map((m) => [m.id, m])).values()];
  const expanded = shown > RECOMMENDED;
  const showMore = async () => {
    const target = shown + RECOMMENDED * 2;
    if (all.length >= target || !more) return setShown(target);
    setBusy(true);
    try {
      const next = await api<{ items: UnifiedMedia[]; more: boolean }>(
        `/api/media/recommendations?id=${encodeURIComponent(id)}&page=${page + 1}`,
      );
      setExtra((old) => [...old, ...next.items]);
      setPage(page + 1);
      setMore(next.more);
      setShown(target);
    } catch (error) {
      // What the sheet already holds still opens.
      setShown(target);
      if (all.length <= shown) toast({ tone: 'bad', text: errorText(t, error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div
        className={cx(
          'md:grid md:grid-cols-6 md:gap-6 xl:grid-cols-8',
          expanded
            ? 'grid grid-cols-3 gap-3.5'
            : 'no-scrollbar -mx-4 -my-2 flex gap-3.5 overflow-x-auto px-4 py-2 md:mx-0 md:overflow-visible md:px-0',
        )}
      >
        {all.slice(0, shown).map((m) => (
          <PosterCard
            key={m.id}
            media={m}
            className={expanded ? 'min-w-0' : 'w-28 shrink-0 md:w-auto'}
          />
        ))}
      </div>
      {(all.length > shown || (more && first.length >= RECOMMENDED)) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void showMore()}
          className={cx(smallButton, 'self-center')}
        >
          {busy ? t('common.working') : t('title.recommendationsMore')}
        </button>
      )}
    </>
  );
}

function Synopsis({ id, original }: { id: string; original: string }) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  // Asked for only on a click: until then the text goes nowhere. One answer per language.
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translated, setTranslated] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = translated ? (translations[language] ?? original) : original;
  const toggle = async () => {
    if (translated || translations[language]) return setTranslated(!translated);
    setBusy(true);
    try {
      const answer = await api<{ text: string | null }>(
        `/api/media/synopsis?id=${encodeURIComponent(id)}&uiLanguage=${language}`,
      );
      if (answer.text) setTranslations((old) => ({ ...old, [language]: answer.text! }));
      setTranslated(Boolean(answer.text));
    } catch (error) {
      toast({ tone: 'bad', text: errorText(t, error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted text-xs tracking-[0.16em] uppercase">
          {t('title.synopsis')}
        </span>
        {textLanguage(original) !== language && (
          <button
            type="button"
            disabled={busy}
            title={translated ? undefined : t('title.translateHint')}
            onClick={() => void toggle()}
            className="text-mid hover:text-fg inline-flex items-center gap-1.5 text-sm disabled:opacity-60"
          >
            <Languages size={15} aria-hidden className={cx(busy && 'animate-pulse')} />
            {t(translated ? 'title.showOriginal' : 'title.translate')}
          </button>
        )}
      </div>
      <p
        className={cx(
          'text-mid text-sm leading-relaxed whitespace-pre-line',
          !open && 'line-clamp-3',
        )}
      >
        {text}
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {text.length > 160 && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-fg self-start underline"
          >
            {open ? t('common.less') : t('common.readMore')}
          </button>
        )}
      </div>
    </div>
  );
}

/** No linked source: search the work's titles in every source, or choose one by hand. */
function NoSource({
  lanes,
  started,
  background = false,
  onSearch,
  href,
}: {
  lanes: Lane[] | null;
  started: boolean;
  background?: boolean;
  onSearch: () => void;
  href: string;
}) {
  const { t } = useI18n();
  const engine = useSuwayomi();
  const pending = (lanes ?? []).filter((l) => l.state === 'loading').length;
  const searching = (started && (lanes === null || pending > 0)) || (!started && background);
  // The search's progress is in the activity panel; the page only says it is under way.
  const id = useId();
  const total = lanes?.length ?? 0;
  useEffect(() => {
    setNotice(id, {
      pending: searching,
      partial: false,
      task: { label: t('activity.task.sourceScan'), done: total - pending, total: total || null },
    });
    return () => setNotice(id, null);
  }, [id, searching, total, pending, t]);
  if (engine.state && engine.state !== 'ok') return <SuwayomiNotice />;
  if (searching) return <p className="text-mid text-sm">{t('sources.matchingLong')}</p>;
  if (lanes?.length === 0)
    return (
      <Notice
        title={t('sources.noSourcesInstalled')}
        action={
          <Link href="/sources" className={smallButton}>
            {t('sources.manage')}
          </Link>
        }
      >
        {t('sources.noSourcesBody')}
      </Notice>
    );
  return (
    <Notice
      title={started ? t('sources.notFound') : t('sources.noLinked')}
      action={
        <span className="flex flex-wrap gap-2">
          <button type="button" onClick={onSearch} className={smallButton}>
            {t('match.autoSearch')}
          </button>
          <Link href={href} className={smallButton}>
            {t('sources.searchOther')}
          </Link>
        </span>
      }
    >
      {started ? t('sources.notFoundBody') : t('sources.noLinkedBody')}
    </Notice>
  );
}

function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** One "Read" action: the built-in reader first, Kavita in the attached menu (or alone). */
function ReadButton({
  bunko,
  kavita,
}: {
  bunko: { href: string; label: string } | null;
  kavita: { href: string; label: string } | null;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  if (!bunko && !kavita) return null;
  if (!bunko)
    return (
      <a href={kavita!.href} target="_blank" rel="noreferrer" className={cx(ghostButton, 'gap-2')}>
        {kavita!.label} ↗
      </a>
    );
  return (
    <div ref={box} className="relative flex">
      <Link
        href={bunko.href}
        className={cx(ghostButton, 'flex-1 gap-2', kavita && 'rounded-r-none pr-4')}
      >
        {bunko.label}
      </Link>
      {kavita && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-label={t('title.readOptions')}
            onClick={() => setOpen((o) => !o)}
            className={cx(ghostButton, 'rounded-l-none border-l border-white/10 px-3.5')}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              aria-hidden
              className={cx('transition-transform', open && 'rotate-180')}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {open && (
            <div className="ui-panel absolute top-[calc(100%+6px)] right-0 z-30 flex min-w-full flex-col rounded-2xl bg-panel-hi p-1 text-sm shadow-[0_18px_40px_rgba(0,0,0,0.55)] ring-1 ring-white/10">
              <Link
                href={bunko.href}
                className="rounded-xl px-3 py-2.5 whitespace-nowrap hover:bg-white/[0.08]"
              >
                {t('title.readInBunko')}
              </Link>
              <a
                href={kavita.href}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl px-3 py-2.5 whitespace-nowrap hover:bg-white/[0.08]"
              >
                {kavita.label} ↗
              </a>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Ask Kavita to rescan this work now (a file added by hand appears without waiting). */
function KavitaRefresh({ trackedId }: { trackedId: number }) {
  const { t } = useI18n();
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const result = await send<{ changed: boolean }>('/api/kavita/refresh', 'POST', {
            trackedId,
          });
          await mutate(libraryKeys);
          toast({
            tone: 'ok',
            text: t(result.changed ? 'kavita.refreshChanged' : 'kavita.refreshSame'),
          });
        } catch (e) {
          toast({ tone: 'bad', text: errorText(t, e) });
        } finally {
          setBusy(false);
        }
      }}
      className="text-mid inline-flex items-center gap-1.5 underline decoration-white/30 underline-offset-4 hover:text-white disabled:opacity-50"
    >
      {busy && <Spinner className="size-3" />}
      {t('kavita.refresh')}
    </button>
  );
}
