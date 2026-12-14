import { expect, it } from 'vitest';
import { bestStream, mergeStreams } from '@/lib/client/playback';
import type { VideoStream } from '@/types/shared';

const pending = { isLoading: true };
const ready = (streams: VideoStream[]) => ({
  isLoading: false,
  data: { streams, subtitles: [], errors: [] },
});
const first = { id: 'a', kind: 'direct', autoplay: true, webReady: true } as VideoStream;
const second = { ...first, id: 'b', kind: 'hls' } as VideoStream;

it('starts either provider immediately and keeps late alternatives for fallback', () => {
  for (const [local, remote] of [
    [pending, ready([first])],
    [ready([first]), pending],
  ]) {
    const partial = mergeStreams(local, remote, true);
    expect(partial.more).toBe(true);
    expect(bestStream(partial.data!.streams)).toBe(first);
  }
  const both = mergeStreams(ready([first]), ready([second]), true);
  expect(bestStream(both.data!.streams, ['a'])).toBe(second);
});

it('skips manual choices and prefers browser-ready streams before uncertain ones', () => {
  const unsure = { ...first, webReady: false };
  expect(bestStream([unsure, second])).toBe(second);
  expect(bestStream([unsure, second], ['b'])).toBe(unsure);
  expect(
    bestStream([
      { ...first, autoplay: false },
      { ...second, kind: 'torrent' },
    ]),
  ).toBeUndefined();
});

it('keeps preferences independent for each video kind and inherits omitted fields', async () => {
  const { videoPreference, VIDEO_KINDS } = await import('@/domain/video-preferences');
  const settings = {
    videoAudio: 'original',
    videoPreferences: {
      anime: { language: 'fr' },
      series: { audio: 'dubbed', language: 'en' },
      extension: { audio: 'vo' },
    },
  } as const;
  expect(VIDEO_KINDS.map((k) => videoPreference(settings, k, 'de'))).toEqual([
    { audio: 'original', language: 'fr' },
    { audio: 'dubbed', language: 'en' },
    { audio: 'original', language: 'de' },
    { audio: 'original', language: 'de' },
    { audio: 'vo', language: 'de' },
  ]);
});
