import type { Settings } from '@/types/shared';
import type { UiLanguage } from '@/i18n/messages';

export const VIDEO_KINDS = ['anime', 'series', 'movies', 'animation', 'extension'] as const;
export type VideoKind = (typeof VIDEO_KINDS)[number];
export type VideoPreferenceKey = VideoKind | `extension:${string}`;
export type VideoPreference = { audio?: 'original' | 'dubbed' | 'vo'; language?: UiLanguage };

export function videoPreference(
  settings: Pick<Settings, 'videoPreferences' | 'videoAudio'> | undefined,
  kind: VideoKind,
  language: string,
  section?: string,
) {
  const base = settings?.videoPreferences?.[kind];
  const override =
    kind === 'extension' && section
      ? settings?.videoPreferences?.[`extension:${section}`]
      : undefined;
  return {
    audio: override?.audio ?? base?.audio ?? settings?.videoAudio ?? 'original',
    language: override?.language ?? base?.language ?? language,
  };
}

export function versionOrder(audio: VideoPreference['audio']) {
  return audio === 'dubbed' ? { dub: 0, multi: 1, sub: 2 } : { sub: 0, multi: 1, dub: 2 };
}
