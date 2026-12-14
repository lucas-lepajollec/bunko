import type { VideoStream, VideoStreams } from '@/types/shared';

export const browserPlayable = (s: VideoStream) => s.kind === 'direct' || s.kind === 'hls';
/** Next stream to start by itself: ones the browser should decode before the doubtful ones. */
export const bestStream = (streams: VideoStream[], skip: string[] = []) => {
  const open = streams.filter((s) => browserPlayable(s) && s.autoplay && !skip.includes(s.id));
  return open.find((s) => s.webReady) ?? open[0];
};
/** One list of streams from several sources: the first ones first, loading until all answer. */
export function mergeStreams(
  local: { data?: VideoStreams; isLoading: boolean },
  remote: { data?: VideoStreams; isLoading: boolean },
  hasLocal: boolean,
): { data?: VideoStreams; isLoading: boolean; more: boolean } {
  const parts = [hasLocal ? local.data : undefined, remote.data].filter((p): p is VideoStreams =>
    Boolean(p),
  );
  const localDone = !hasLocal || Boolean(local.data) || !local.isLoading;
  const remoteDone = Boolean(remote.data) || !remote.isLoading;
  // Either provider can answer first. Keep an empty list pending until both finish.
  const ready =
    parts.some((p) => p.streams.length > 0) || (localDone && remoteDone && parts.length > 0);
  return {
    data: ready
      ? {
          streams: parts.flatMap((p) => p.streams),
          subtitles: parts.flatMap((p) => p.subtitles),
          errors: parts.flatMap((p) => p.errors),
        }
      : undefined,
    isLoading: !ready && !(localDone && remoteDone),
    // Sources still answering while the list already shows.
    more: ready && !(localDone && remoteDone),
  };
}
