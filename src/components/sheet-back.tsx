'use client';
import { ArrowLeft } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import {
  loadOrigins,
  recordMove,
  saveOrigins,
  sheetOf,
  skipNextMove,
  takePending,
} from '@/lib/client/sheet-origin';
import { RESTORE_SCROLL_EVENT } from './scroll-memory';

/** Remembers, for each work sheet, the page it was opened from (see `sheet-origin`). */
export function SheetTrail() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const previous = useRef<string | null>(null);
  const traversed = useRef(false);
  useEffect(() => {
    // Browser back/forward: the page is already in the history, its origin stays as it was.
    const onPop = () => {
      traversed.current = true;
    };
    window.addEventListener('popstate', onPop, { capture: true });
    return () => window.removeEventListener('popstate', onPop, { capture: true });
  }, []);
  useEffect(() => {
    const here = search ? `${pathname}?${search}` : pathname;
    const pending = takePending();
    const from = previous.current;
    previous.current = here;
    if (traversed.current) {
      traversed.current = false;
      return;
    }
    const sheet = sheetOf(here);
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
 * Leaves the work: back to the page the sheet was opened from, at its scroll position, even after
 * reading chapters in between; home when the sheet was opened directly (shared link, PWA).
 */
export function SheetBackButton() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const leave = () => {
    const origin = loadOrigins()[sheetOf(pathname) ?? ''];
    if (!origin && window.history.length > 1) return router.back();
    skipNextMove();
    if (origin) window.dispatchEvent(new Event(RESTORE_SCROLL_EVENT));
    router.push(origin ?? '/');
  };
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
