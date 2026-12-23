import { useEffect } from 'react';
import type { DiscoverPage, ReleasesPage } from '@/types/shared';

/** A retained pending snapshot is no longer loading after its request failed. */
export function catalogLoading(pages: DiscoverPage[] | undefined, failed: boolean) {
  const pending = !failed && Boolean(pages?.some((p) => p.pending));
  const partial = failed || Boolean(pages?.some((p) => p.partial || p.warnings?.length));
  return { pending, partial, interval: pending ? 1500 : partial ? 30_000 : 0 };
}

/**
 * Same rule for the release view. A list with nothing in it is asked again sooner: the reader is
 * waiting for it, where one already on screen only gets completed.
 */
export function releasesLoading(pages: ReleasesPage[] | undefined, failed: boolean) {
  const pending = !failed && Boolean(pages?.some((p) => p?.pending));
  const partial = failed || Boolean(pages?.some((p) => p?.partial));
  const empty = !pages?.some((p) => p?.items.length);
  const interval = pending ? (empty ? 1500 : 4000) : partial ? (empty ? 10_000 : 60_000) : 0;
  return { pending, partial, interval };
}

/**
 * Runs `reload` every `interval` ms (0 = never) while the page is visible and online, one at a
 * time, and right away when the page comes back to the front.
 */
export function useReloadWhile(interval: number, reload: () => Promise<unknown>) {
  useEffect(() => {
    if (!interval) return;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped || running) return;
      if (document.visibilityState === 'hidden' || !navigator.onLine) {
        timer = setTimeout(poll, interval);
        return;
      }
      running = true;
      await reload().catch(() => {});
      running = false;
      if (!stopped) timer = setTimeout(poll, interval);
    };
    const resume = () => {
      clearTimeout(timer);
      void poll();
    };
    timer = setTimeout(poll, interval);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
    };
  }, [interval, reload]);
}
