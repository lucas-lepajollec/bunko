'use client';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AnimeSeasonList, SeasonAnime } from '@/types/shared';
import { useApi } from '@/lib/client/api';
import { formatStartDate, nextSeason, seasonOf } from '@/lib/client/season';
import { useViewState } from '@/lib/client/view-state';
import { dateFormat } from '@/lib/intl';
import { useI18n } from '@/i18n/I18nProvider';
import { LoadNotice } from './load-notice';
import { PosterCard } from './media';
import { MineToggle, PlanningHeader, foldTitle } from './planning-header';
import { ScrollStrip } from './scroll-strip';
import { Select } from './select';
import { SlidingHighlight } from './sliding-highlight';
import { Empty, ErrorNote, Pill, PosterSkeletons } from './ui';

const NOW = 'now';
const SORTS = ['popular', 'date', 'score', 'title'] as const;
type Sort = (typeof SORTS)[number];

/** Partial dates come after the full ones of their month or year, unknown ones last. */
const dateKey = (date: string | null) => (date ?? '').padEnd(10, '~');
const compare = {
  popular: () => 0, // As received.
  score: (a: SeasonAnime, b: SeasonAnime) => (b.media.score ?? -1) - (a.media.score ?? -1),
  title: (a: SeasonAnime, b: SeasonAnime) => a.media.title.localeCompare(b.media.title),
  next: (a: SeasonAnime, b: SeasonAnime) =>
    (a.next?.airingAt ?? '~').localeCompare(b.next?.airingAt ?? '~'),
  start: (a: SeasonAnime, b: SeasonAnime) =>
    dateKey(a.media.startDate).localeCompare(dateKey(b.media.startDate)),
};

/** Planning › Seasons: what is on the air, this season and the two after it. */
export function AnimeSeasons() {
  const { t, n, locale } = useI18n();
  const [opened] = useState(Date.now);
  const seasons = useMemo(() => {
    const current = seasonOf();
    const next = nextSeason(current);
    return [current, next, nextSeason(next)].map((s) => ({ ...s, id: `${s.season}-${s.year}` }));
  }, []);
  // In the address, like the week's choices: back from a work returns to the same season.
  const [shown, setShown] = useViewState<string>('season', NOW, [NOW, ...seasons.map((s) => s.id)]);
  const [sort, setSort] = useViewState<Sort>('sort', 'popular', SORTS);
  const [mine, setMine] = useViewState<'0' | '1'>('mine', '0', ['0', '1']);
  const filterText = foldTitle((useSearchParams().get('q') ?? '').trim());
  const season = seasons.find((s) => s.id === shown);
  const list = useApi<AnimeSeasonList>(
    `/api/planning/season${season ? `?season=${season.season}&year=${season.year}` : ''}`,
    // Loaded in one go; a refusal is asked again without a reload.
    {
      refreshInterval: (data) =>
        data?.pending ? 1500 : data?.partial && !data.items.length ? 10_000 : 0,
    },
  );
  const loading = !list.error && (!list.data || Boolean(list.data.pending));
  const items = (list.data?.items ?? [])
    .filter((x) => mine === '0' || x.media.trackedId !== null)
    .filter(
      (x) =>
        !filterText ||
        foldTitle([x.media.title, ...x.media.altTitles].join(' ')).includes(filterText),
    )
    .sort(compare[sort === 'date' ? (season ? 'start' : 'next') : sort]);

  const when = ({ media, next }: SeasonAnime) => {
    if (media.status === 'FINISHED') return t('status.finished');
    if (media.status !== 'RELEASING')
      return formatStartDate(media.startDate, locale) ?? t('planning.season.noDate');
    if (!next) return t('status.releasing');
    const at = new Date(next.airingAt);
    // The weekday says enough within a week; further away (a break), the date.
    const near = at.getTime() - opened < 6 * 86400_000;
    const day = dateFormat(
      locale,
      near
        ? { weekday: 'short', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short' },
    ).format(at);
    return `${t('episodes.short', { n: n(next.episode) })} · ${day}`;
  };
  const label = (s: { season: string; year: number }) => `${t(`season.${s.season}`)} ${s.year}`;
  return (
    <>
      <PlanningHeader aside={season ? label(season) : t('planning.season.nowAside')} />
      <LoadNotice pending={loading} partial={list.data?.partial} />
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <ScrollStrip
          role="group"
          aria-label={t('planning.season')}
          wrapperClassName="-mx-4 md:mx-0"
          className="gap-2 px-4 md:px-0"
        >
          <SlidingHighlight />
          {[{ id: NOW, name: t('planning.season.now') }]
            .concat(seasons.map((s) => ({ id: s.id, name: label(s) })))
            .map((s) => (
              <Pill
                key={s.id}
                active={(season?.id ?? NOW) === s.id}
                onClick={() => setShown(s.id)}
                className="h-10 px-[18px]"
              >
                {s.name}
              </Pill>
            ))}
        </ScrollStrip>
        {/* One row; on phones it scrolls like the season pills. */}
        <div className="no-scrollbar -mx-4 -my-1 flex items-center gap-2 overflow-x-auto px-4 py-1 *:shrink-0 md:mx-0 md:my-0 md:ml-auto md:overflow-visible md:p-0">
          <MineToggle on={mine === '1'} onChange={(on) => setMine(on ? '1' : '0')} />
          <Select
            label={t('catalog.sort')}
            className="h-10!"
            value={sort}
            onChange={(v) => setSort(v as Sort)}
            options={[
              { value: 'popular', label: t('library.sort.popular') },
              {
                value: 'date',
                label: t(season ? 'library.sort.released.video' : 'planning.season.next'),
              },
              { value: 'score', label: t('library.sort.score') },
              { value: 'title', label: t('library.sort.title') },
            ]}
          />
        </div>
      </div>
      {list.error && <ErrorNote error={list.error} />}
      <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 md:grid-cols-6 md:gap-x-6 md:gap-y-9 xl:grid-cols-8">
        {items.map((x, i) => (
          <PosterCard key={x.media.id} media={x.media} priority={i < 12} subtitle={when(x)} />
        ))}
        {loading && <PosterSkeletons count={24} />}
      </div>
      {!loading &&
        !list.error &&
        !items.length &&
        (list.data?.partial && !list.data.items.length ? (
          <Empty title={t('catalog.releasesBusy')}>{t('catalog.releasesBusyBody')}</Empty>
        ) : (
          <Empty title={t(mine === '1' ? 'planning.season.noneMine' : 'planning.season.none')} />
        ))}
    </>
  );
}
