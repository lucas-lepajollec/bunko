'use client';
import { ArrowLeft } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import {
  loadOrigins,
  placeOf,
  recordMove,
  saveOrigins,
  skipNextMove,
  stepsBack,
  takePending,
} from '@/lib/client/sheet-origin';
import { RESTORE_SCROLL_EVENT } from './scroll-memory';

/** Remembers, for each work sheet and source, the page it was opened from (see `sheet-origin`). */
export function SheetTrail() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const previous = useRef<string | null>(null);
  /** Address a browser back/forward is going to. */
  const traversed = useRef<string | null>(null);
  useEffect(() => {
    // Browser back/forward: the page is already in the history, its origin stays as it was.
    const onPop = () => {
      traversed.current = window.location.pathname;
    };
    window.addEventListener('popstate', onPop, { capture: true });
    return () => window.removeEventListener('popstate', onPop, { capture: true });
  }, []);
  useEffect(() => {
    const here = search ? `${pathname}?${search}` : pathname;
    const pending = takePending();
    const from = previous.current;
    previous.current = here;
    const back = traversed.current === pathname;
    traversed.current = null;
    if (back) return;
    const sheet = placeOf(here);
    if (pending?.carryFrom && sheet) {
      // A redirect between sheets of one work keeps where the work was opened from.
      const origins = loadOrigins();
      const origin = origins[pending.carryFrom];
      if (origin) saveOrigins({ ...origins, [sheet]: origin });
      return;
    }
    if (pending) return;
    const origins = loadOrigins();
    const next = recordMove(origins, from, here);
    if (next !== origins) saveOrigins(next);
  }, [pathname, search]);
  return null;
}

/**
 * Leaves a work or a source: back to the page it was opened from, at its scroll position, even
 * after reading chapters or looking at works in between; `fallback` when it was opened directly
 * (shared link, PWA).
 */
export function useLeave(fallback: string) {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(() => {
    const origin = loadOrigins()[placeOf(pathname) ?? ''];
    if (origin) {
      const nav = (
        window as {
          navigation?: {
            entries?: () => { url: string | null }[];
            currentEntry?: { index: number };
          };
        }
      ).navigation;
      const steps =
        nav?.entries && nav.currentEntry
          ? stepsBack(
              nav.entries().map((e) => e.url),
              nav.currentEntry.index,
              origin,
            )
          : null;
      if (steps !== null) return window.history.go(steps);
      window.dispatchEvent(new Event(RESTORE_SCROLL_EVENT));
    }
    skipNextMove();
    // Next.js would scroll the page to its top after the position is restored.
    router.push(origin ?? fallback, { scroll: !origin });
  }, [pathname, router, fallback]);
}

export function SheetBackButton() {
  const { t } = useI18n();
  const leave = useLeave('/');
  return (
    <button
      type="button"
      onClick={leave}
      // Sits under the header, over the artwork, without moving the sheet.
      className="absolute top-[72px] left-4 inline-flex h-8 items-center gap-1.5 rounded-full bg-black/35 px-3 text-sm text-white/85 backdrop-blur-md transition-colors hover:bg-black/55 hover:text-white md:left-10 desktop-nav:top-[108px]"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('common.back')}
    </button>
  );
}
