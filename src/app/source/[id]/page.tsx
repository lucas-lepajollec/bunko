'use client';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { WorkMarks } from '@/components/work-marks';
import { SourcesUniverseGate } from '@/components/universe-sources';
import { ManagedImage } from '@/components/managed-image';
import { Select } from '@/components/select';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWRInfinite from 'swr/infinite';
import type { BrowsePage, BrowseRequest, SourceFilter, SourceInfo } from '@/types/shared';
import { send, useApi } from '@/lib/client/api';
import {
  changesFrom,
  filterKey as keyOf,
  readSourceView,
  valuesFrom,
  writeSourceView,
  type FilterValues as Values,
  type SourceView,
} from '@/lib/client/source-browse';
import { useI18n } from '@/i18n/I18nProvider';
import { Page, SearchIcon } from '@/components/shell';
import { SuwayomiNotice } from '@/components/service';
import { useLeave } from '@/components/sheet-back';
import { Cover, Dot, Empty, ErrorNote, PosterSkeletons, cx, smallButton } from '@/components/ui';

type Mode = BrowseRequest['mode'];

export default function SourcePage() {
  return (
    <SourcesUniverseGate>
      <SourcePageContent />
    </SourcesUniverseGate>
  );
}

function SourcePageContent() {
  const { id } = useParams<{ id: string }>();
  const { sourceLanguage, t, n } = useI18n();
  const sources = useApi<SourceInfo[]>('/api/sources');
  const filters = useApi<SourceFilter[]>(`/api/sources/${id}/filters`);
  const source = sources.data?.find((s) => s.id === id);
  // Mode, search and applied filters live in the address: coming back from a work finds the
  // results (and the scroll position) as they were left.
  const params = useSearchParams();
  const view = useMemo(() => readSourceView(params), [params]);
  const { mode } = view;
  const [query, setQuery] = useState(view.query);
  const [values, setValues] = useState<Values>(() => valuesFrom(view.changes));
  const results = useRef<HTMLDivElement>(null);
  const show = (next: SourceView) => {
    const url = new URL(window.location.href);
    writeSourceView(url.searchParams, next);
    window.history.replaceState(null, '', url); // Null state: see `useViewState`.
    // New results start at their top (the phone's bar stays within reach far down the list).
    if ((results.current?.getBoundingClientRect().top ?? 0) < 0) results.current?.scrollIntoView();
  };
  const leave = useLeave('/sources?provider=reading');
  const backRef = useRef<HTMLButtonElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!backRef.current) return;
    const observer = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting));
    observer.observe(backRef.current);
    return () => observer.disconnect();
  }, []);
  const pages = useSWRInfinite<BrowsePage>(
    (index, prev: BrowsePage | null) =>
      prev && !prev.hasNextPage
        ? null
        : ['browse', id, mode, view.query, JSON.stringify(view.changes), index + 1],
    (key) => {
      const [, , m, q, changes, page] = key as [string, string, Mode, string, string, number];
      return send<BrowsePage>(`/api/sources/${id}/browse`, 'POST', {
        mode: m,
        page,
        ...(m === 'SEARCH' ? { query: q, filters: JSON.parse(changes) } : {}),
      });
    },
    { revalidateFirstPage: false },
  );
  const items = (pages.data ?? []).flatMap((p) => p.items);
  const last = pages.data?.[pages.data.length - 1];
  const loading =
    pages.isLoading ||
    (pages.size > 0 && pages.data && typeof pages.data[pages.size - 1] === 'undefined');
  const info = source ?? last?.source;
  const apply = () =>
    show({
      mode: 'SEARCH',
      query: query.trim(),
      changes: changesFrom(filters.data ?? [], values),
    });
  const reset = () => {
    setValues({});
    if (mode === 'SEARCH') show({ ...view, changes: [] });
  };
  const browse = (m: Mode) =>
    m === 'SEARCH' ? apply() : show({ mode: m, query: '', changes: [] });
  const setValue = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));
  const [sheet, setSheet] = useState(false);
  const hasFilters = Boolean(filters.data?.length);
  // Filters in use: those applied to the results shown.
  const active = view.changes.length;
  return (
    <Page className="pb-16">
      <button
        ref={backRef}
        type="button"
        onClick={leave}
        className="text-mid -mb-2 inline-flex h-9 items-center gap-1.5 self-start text-sm hover:text-white"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('common.back')}
      </button>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:gap-6">
        <div className="flex items-end gap-4 md:gap-6">
          {info?.iconUrl ? (
            <ManagedImage
              src={info.iconUrl}
              alt=""
              className="size-14 rounded-2xl md:size-[72px] md:rounded-[18px]"
            />
          ) : (
            <span className="bg-hover font-display flex size-14 items-center justify-center rounded-2xl text-2xl font-extrabold md:size-[72px]">
              {info?.name?.[0] ?? '·'}
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-muted text-[11px] tracking-[0.16em] uppercase md:text-xs">
              {t('source.kicker', { lang: sourceLanguage(info?.lang ?? '') })}
            </span>
            <h1 className="font-display truncate text-[34px] leading-none font-extrabold tracking-[-0.04em] md:text-[52px]">
              {info?.name ?? '…'}
            </h1>
          </div>
        </div>
        {info && (
          <span className="text-mid flex items-center gap-2 text-[13px] md:mb-1.5">
            <Dot
              tone={
                info.health.state === 'ok'
                  ? 'ok'
                  : info.health.state === 'slow'
                    ? 'warn'
                    : info.health.state === 'error'
                      ? 'bad'
                      : 'idle'
              }
            />
            {info.health.latencyMs !== null
              ? t('sources.health.latency', {
                  s: n(info.health.latencyMs / 1000, { maximumFractionDigits: 1 }),
                })
              : t('sources.health.unknown')}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-3 md:grid md:grid-cols-[280px_minmax(0,1fr)] md:gap-12">
        <aside
          aria-label={t('source.filters')}
          className="no-scrollbar flex flex-col gap-3 md:sticky md:top-28 md:max-h-[calc(100dvh-8rem)] md:gap-5 md:self-start md:overflow-y-auto"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
            className="text-muted flex h-11 items-center gap-2.5 rounded-full bg-white/[0.07] px-4 text-sm"
          >
            <SearchIcon size={15} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('source.searchHere')}
              aria-label={t('source.searchHere')}
              enterKeyHint="search"
              className="text-fg min-w-0 flex-1 bg-transparent outline-none"
            />
          </form>
          <div
            className="hidden gap-1 md:flex md:flex-col"
            role="group"
            aria-label={t('source.mode')}
          >
            {(['POPULAR', 'LATEST', 'SEARCH'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => browse(m)}
                className={cx(
                  'h-10 rounded-[10px] px-3.5 text-left text-sm',
                  mode === m ? 'bg-fg/12 text-white' : 'text-mid',
                )}
              >
                {t(`source.mode.${m}`)}
              </button>
            ))}
          </div>
          {hasFilters && (
            <details className="group hidden flex-col md:flex" open>
              <summary className="text-muted border-line cursor-pointer list-none border-t pt-4 font-serif text-[19px] italic">
                {t('source.extensionFilters')}
              </summary>
              <div className="mt-4 flex flex-col gap-5">
                <FilterList
                  filters={filters.data ?? []}
                  path={[]}
                  values={values}
                  setValue={setValue}
                />
                <FilterActions onApply={apply} onReset={reset} />
              </div>
            </details>
          )}
          {filters.error && <ErrorNote error={filters.error} />}
        </aside>
        {/* Phones: back, two modes and Filters on one row that follows the results down the page;
            the filters open in a sheet. */}
        <div
          className={cx(
            'sticky top-[calc(var(--app-safe-top)+8px)] z-40 -mx-1 flex items-center gap-1 rounded-full p-1 transition-colors md:hidden',
            away && 'bg-raised/90 backdrop-blur-md',
          )}
        >
          {away && (
            <button
              type="button"
              onClick={leave}
              aria-label={t('common.back')}
              className="flex size-9 shrink-0 items-center justify-center rounded-full"
            >
              <ArrowLeft className="size-[18px]" aria-hidden />
            </button>
          )}
          <div className="flex gap-1" role="group" aria-label={t('source.mode')}>
            {(['POPULAR', 'LATEST'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => browse(m)}
                className={cx(
                  'h-9 rounded-full px-3.5 text-sm',
                  mode === m ? 'bg-fg/12 text-white' : 'text-mid',
                )}
              >
                {t(`source.modeShort.${m}`)}
              </button>
            ))}
          </div>
          {hasFilters && (
            <button
              type="button"
              aria-pressed={mode === 'SEARCH'}
              onClick={() => setSheet(true)}
              className={cx(
                'ml-auto inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm',
                mode === 'SEARCH' ? 'bg-fg/12 text-white' : 'text-mid bg-white/[0.06]',
              )}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              {t('catalog.filters')}
              {active > 0 && (
                <span className="bg-fg text-bg min-w-5 rounded-full px-1.5 text-xs leading-5 font-semibold tabular-nums">
                  {n(active)}
                </span>
              )}
            </button>
          )}
        </div>
        <Dialog.Root open={sheet} onOpenChange={setSheet}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
            <Dialog.Content className="ui-panel bg-bg border-line fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-3xl border-t outline-none">
              <div className="flex items-center gap-3 px-5 pt-5 pb-3">
                <Dialog.Title className="font-display flex-1 text-[24px] leading-none font-extrabold tracking-[-0.03em]">
                  {t('catalog.filters')}
                </Dialog.Title>
                <Dialog.Description className="sr-only">
                  {t('source.extensionFilters')}
                </Dialog.Description>
                <Dialog.Close
                  className="text-mid -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/[0.08]"
                  aria-label={t('common.close')}
                >
                  ✕
                </Dialog.Close>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pb-4">
                <FilterList
                  filters={filters.data ?? []}
                  path={[]}
                  values={values}
                  setValue={setValue}
                />
              </div>
              <div className="border-line border-t px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <FilterActions
                  onApply={() => {
                    apply();
                    setSheet(false);
                  }}
                  onReset={reset}
                />
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <div
          ref={results}
          className="mt-2 flex min-w-0 scroll-mt-20 flex-col gap-6 md:mt-0 md:scroll-mt-32"
        >
          <SuwayomiNotice />
          {pages.error && <ErrorNote error={pages.error} />}
          <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 md:gap-x-[22px] md:gap-y-8 xl:grid-cols-6">
            {items.map((it) => (
              <Link
                key={it.suwayomiMangaId}
                href={`/title/suwayomi/${it.suwayomiMangaId}`}
                className="group flex min-w-0 flex-col gap-2"
              >
                <span className="relative block transition-transform duration-300 group-hover:-translate-y-1">
                  <Cover src={it.thumbnailUrl} />
                  <WorkMarks mark={null} inLibrary={it.trackedId !== null} />
                </span>
                <span className="line-clamp-2 text-xs leading-snug font-medium md:text-[13px]">
                  {it.title}
                </span>
              </Link>
            ))}
            {loading && <PosterSkeletons count={12} />}
          </div>
          {!loading && !pages.error && items.length === 0 && <Empty title={t('source.empty')} />}
          {last?.hasNextPage && !loading && (
            <button
              type="button"
              onClick={() => pages.setSize(pages.size + 1)}
              className={cx(smallButton, 'h-11 self-center px-6 text-sm')}
            >
              {t('common.loadMore')}
            </button>
          )}
        </div>
      </div>
    </Page>
  );
}

function FilterActions({ onApply, onReset }: { onApply: () => void; onReset: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={onApply}
        className="bg-fg text-bg h-10 flex-1 rounded-full text-sm font-semibold"
      >
        {t('source.apply')}
      </button>
      <button type="button" onClick={onReset} className={smallButton}>
        {t('source.reset')}
      </button>
    </div>
  );
}

/** Long groups (genres…) fold, so the other filters stay within reach. */
const FOLD_OVER = 8;

function FilterList({
  filters,
  path,
  values,
  setValue,
}: {
  filters: SourceFilter[];
  path: number[];
  values: Values;
  setValue: (key: string, v: unknown) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      {filters.map((f) => {
        const k = keyOf([...path, f.position]);
        const label = (
          <span className="text-muted text-xs tracking-[0.14em] uppercase">{f.name}</span>
        );
        switch (f.kind) {
          case 'separator':
            return <hr key={k} className="border-line" />;
          case 'header':
            return (
              <p key={k} className="text-mid text-xs">
                {f.name}
              </p>
            );
          case 'select':
            return (
              <div key={k} className="flex flex-col gap-2">
                {label}
                <Select
                  label={f.name}
                  value={String((values[k] as number | undefined) ?? f.default)}
                  onChange={(v) => setValue(k, Number(v))}
                  options={f.values.map((v, i) => ({ value: String(i), label: v }))}
                />
              </div>
            );
          case 'text':
            return (
              <label key={k} className="flex flex-col gap-2">
                {label}
                <input
                  value={(values[k] as string | undefined) ?? f.default}
                  onChange={(e) => setValue(k, e.target.value)}
                  className="border-line bg-raised h-9 rounded-full border px-3 text-sm"
                />
              </label>
            );
          case 'checkbox': {
            const on = (values[k] as boolean | undefined) ?? f.default;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setValue(k, !on)}
                className={cx(
                  'h-[30px] self-start rounded-full px-3 text-[13px]',
                  on ? 'bg-fg text-bg' : 'bg-white/[0.07]',
                )}
              >
                {f.name}
              </button>
            );
          }
          case 'tristate': {
            const state = (values[k] as string | undefined) ?? f.default;
            const next =
              state === 'IGNORE' ? 'INCLUDE' : state === 'INCLUDE' ? 'EXCLUDE' : 'IGNORE';
            return (
              <button
                key={k}
                type="button"
                title={t(`source.tristate.${state}`)}
                onClick={() => setValue(k, next)}
                className={cx(
                  'h-[30px] self-start rounded-full px-3 text-[13px]',
                  state === 'INCLUDE'
                    ? 'bg-fg text-bg'
                    : state === 'EXCLUDE'
                      ? 'text-bad bg-[#f87171]/15 line-through'
                      : 'bg-white/[0.07]',
                )}
              >
                {f.name}
              </button>
            );
          }
          case 'sort': {
            const s = (values[k] as { index: number; ascending: boolean } | undefined) ??
              f.default ?? { index: 0, ascending: false };
            return (
              <div key={k} className="flex flex-col gap-2">
                {label}
                <div className="flex gap-2">
                  <Select
                    label={f.name}
                    value={String(s.index)}
                    onChange={(v) => setValue(k, { ...s, index: Number(v) })}
                    options={f.values.map((v, i) => ({ value: String(i), label: v }))}
                    className="flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => setValue(k, { ...s, ascending: !s.ascending })}
                    aria-label={s.ascending ? t('source.ascending') : t('source.descending')}
                    className={smallButton}
                  >
                    {s.ascending ? '↑' : '↓'}
                  </button>
                </div>
              </div>
            );
          }
          case 'group': {
            const chips = (
              <div className="flex flex-wrap gap-1.5">
                <FilterList
                  filters={f.filters}
                  path={[...path, f.position]}
                  values={values}
                  setValue={setValue}
                />
              </div>
            );
            if (f.filters.length <= FOLD_OVER)
              return (
                <div key={k} className="flex flex-col gap-2.5">
                  {label}
                  {chips}
                </div>
              );
            const picked = changesFrom(f.filters, values, [...path, f.position]).length;
            return (
              <details key={k} className="group/fold flex flex-col">
                <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2">
                  {label}
                  {picked > 0 && (
                    <span className="bg-fg text-bg min-w-5 rounded-full px-1.5 text-center text-xs leading-5 font-semibold tabular-nums">
                      {picked}
                    </span>
                  )}
                  <ChevronDown
                    aria-hidden
                    className="text-mid ml-auto size-4 transition-transform group-open/fold:rotate-180"
                  />
                </summary>
                <div className="mt-2.5">{chips}</div>
              </details>
            );
          }
        }
      })}
    </>
  );
}
