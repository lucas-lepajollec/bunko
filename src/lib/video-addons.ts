import { languageOf } from '@/i18n/source-language';
export { languageOf } from '@/i18n/source-language';
import {
  videoPreference,
  versionOrder,
  type VideoKind,
  type VideoPreference,
} from '@/domain/video-preferences';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { VideoAddon, VideoStream, VideoStreams, VideoSubtitle } from '@/types/shared';
import { ensureAnimeIds, idsOfAnilist, sharesImdb, tmdbEntries } from './anime-ids';
import { naturalEpisode } from './anime-franchise';
import { AppError } from './errors';
import {
  noteExtensionSections,
  pruneExtensionSections,
  visibleExtensionSections,
} from './extension-catalog-state';
import { KINDS, isKind, type Kind } from '@/domain/kinds';
import type { ExtensionSection } from '@/types/shared';
import { addonId, getSettings, updateSettings } from './settings';
import { relayPath, safeHeaders, subtitlePath } from './video-relay';
import { onPublicInternet, plausiblyPublic, safeJson } from './safe-fetch';
import { tenantId, tenantState } from './tenant-context';

/**
 * Video extensions speak the Stremio addon protocol: a manifest says which ids an addon knows
 * (Kitsu, IMDb, MyAnimeList…), `/stream/{type}/{id}.json` lists the streams of an episode and
 * `/subtitles/{type}/{id}.json` its subtitles. Bunko ships no addon and no source of its own: the
 * user adds the ones they choose. Manifest addresses often carry the user's account keys, so they
 * never leave the server: the interface sees an id, a name and a host.
 */
const resource = z.union([
  z.string(),
  z
    .object({
      name: z.string(),
      types: z.array(z.string()).optional(),
      idPrefixes: z.array(z.string()).optional(),
    })
    .passthrough(),
]);
const catalog = z
  .object({
    type: z.string(),
    id: z.string(),
    name: z.string().optional(),
    /**
     * The section its works form. The name of one of Bunko's video kinds (`anime`…) joins that
     * kind; any other id is a section of the generic extension kind, shown as `categoryName`.
     */
    category: z.string().max(40).optional(),
    categoryName: z.string().max(60).optional(),
    extra: z
      .array(
        z
          .object({
            name: z.string().max(40),
            isRequired: z.boolean().optional(),
            options: z.array(z.string().max(100)).max(100).optional(),
          })
          .passthrough(),
      )
      .max(20)
      .optional(),
  })
  .passthrough();
const manifestSchema = z
  .object({
    id: z.string().optional(),
    name: z.string(),
    description: z.string().optional(),
    resources: z.array(resource).default([]),
    types: z.array(z.string()).default([]),
    idPrefixes: z.array(z.string()).optional(),
    catalogs: z.array(catalog).default([]),
    /** Stremio's own flag: an adult extension (its sections need the full 18+ mode). */
    behaviorHints: z
      .object({ adult: z.boolean().optional() })
      .passthrough()
      .optional()
      .catch(undefined),
  })
  .passthrough();
type Manifest = z.infer<typeof manifestSchema>;
type Resource = 'stream' | 'subtitles';
/** The generic catalog type an extension may expose: its content and names are runtime only. */
export const EXTENSION_CATALOG_TYPE = 'extvideo';
const SECTION_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
/** Video kinds a catalog may join by naming them (the extension kind itself excluded). */
const nativeKind = (category: string | undefined): Kind | null =>
  category && isKind(category) && category !== 'extension' && KINDS[category].family === 'video'
    ? category
    : null;
function extvideoCatalogs(m: Manifest, addonId: string): ExtensionCatalog[] {
  const adult = m.behaviorHints?.adult === true;
  return m.catalogs
    .filter((c) => c.type === EXTENSION_CATALOG_TYPE)
    .map((c) => {
      const category = c.category?.trim().toLowerCase();
      const native = nativeKind(category);
      // No usable category: the extension itself is the section, under its own name.
      const id = !native && category && SECTION_ID.test(category) ? category : addonId;
      return {
        id: c.id,
        name: c.name ?? c.id,
        native,
        section: native
          ? null
          : { id, name: c.categoryName?.trim() || (id === addonId ? m.name : category!), adult },
        search: Boolean(c.extra?.some((extra) => extra.name === 'search')),
        searchOnly: Boolean(c.extra?.some((extra) => extra.name === 'search' && extra.isRequired)),
        genres: c.extra?.find((extra) => extra.name === 'genre')?.options,
        tags: c.extra?.find((extra) => extra.name === 'tag')?.options,
      };
    });
}
/** The extension sections a manifest declares (one per section id). */
function sectionsOf(catalogs: ExtensionCatalog[]): ExtensionSection[] {
  const out = new Map<string, ExtensionSection>();
  for (const c of catalogs)
    if (c.section && !out.has(c.section.id)) out.set(c.section.id, c.section);
  return [...out.values()];
}
export interface ExtensionCatalog {
  id: string;
  name: string;
  /** Joins one of Bunko's own video kinds instead of an extension section. */
  native: Kind | null;
  section: ExtensionSection | null;
  /** Accepts a `search` extra; `searchOnly` when it requires one (a search-only list). */
  search: boolean;
  searchOnly: boolean;
  genres?: string[];
  tags?: string[];
}
export interface ExtensionCatalogAddon {
  /** Server-side manifest address (never sent to the browser). */
  url: string;
  id: string;
  name: string;
  /** Declared adult (`behaviorHints.adult`): read only in the account's full 18+ mode. */
  adult: boolean;
  catalogs: ExtensionCatalog[];
}

/** Optional, generic per-source health: an extension may expose it at `{baseManifest}/health.json`. */
const healthSchema = z
  .object({
    schema: z.literal(1).optional(),
    summary: z
      .object({
        total: z.number().optional(),
        ok: z.number(),
        warning: z.number(),
        down: z.number(),
        off: z.number(),
      })
      .passthrough(),
    sources: z
      .array(
        z
          .object({
            name: z.string().max(80),
            status: z.enum(['ok', 'warning', 'down']),
            enabled: z.boolean().optional(),
            // Optional counters over the extension's recent window, and when it last answered.
            success: z.number().int().nonnegative().optional().catch(undefined),
            empty: z.number().int().nonnegative().optional().catch(undefined),
            errors: z.number().int().nonnegative().optional().catch(undefined),
            lastSeen: z.number().nonnegative().max(8.64e15).nullable().optional().catch(undefined),
          })
          .passthrough(),
      )
      .max(200)
      .default([]),
  })
  .passthrough();

const base = (url: string) => url.replace(/\/manifest\.json(?:\?.*)?$/, '').replace(/\/+$/, '');

/** `stremio://host/…` install links are the same manifest over HTTPS. */
export function normalizeAddonUrl(raw: string) {
  const value = raw.trim().replace(/^stremio:\/\//i, 'https://');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Not a manifest address', 400);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new AppError('VALIDATION_ERROR', 'Not a manifest address', 400);
  return /\/manifest\.json$/.test(url.pathname)
    ? url.toString()
    : `${base(url.toString())}/manifest.json`;
}

/** Extension manifests and health are runtime configuration: memory only, per account. */
const addonMemory = tenantState(() => new Map<string, { at: number; value: unknown }>());
async function addonCached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const state = addonMemory();
  const hit = state.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const value = await load();
  for (const [k, v] of state) if (Date.now() - v.at > 24 * 3600_000) state.delete(k);
  state.set(key, { at: Date.now(), value });
  if (state.size > 200) state.delete(state.keys().next().value!);
  return value;
}
async function manifest(url: string, signal?: AbortSignal): Promise<Manifest> {
  return addonCached(`manifest:${addonId(url)}`, 6 * 3600_000, async () => {
    const data = await safeJson(`${base(url)}/manifest.json`, {
      timeoutMs: 8000,
      signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]),
      allowConfiguredHosts: true,
    });
    return manifestSchema.parse(data);
  });
}
const resourcesOf = (m: Manifest) =>
  [...new Set(m.resources.map((r) => (typeof r === 'string' ? r : r.name)))].filter(
    (r): r is Resource => r === 'stream' || r === 'subtitles',
  );

/**
 * Reads the optional health document next to the manifest. Absent, unreadable or invalid means
 * "no health", never an error: the extension keeps working exactly as before.
 */
async function addonHealth(url: string, signal?: AbortSignal) {
  return addonCached(`health:${addonId(url)}`, 60_000, async () => {
    try {
      const data = await safeJson(`${base(url)}/health.json`, {
        timeoutMs: 3000,
        signal: AbortSignal.any([AbortSignal.timeout(4000), ...(signal ? [signal] : [])]),
        allowConfiguredHosts: true,
      });
      const parsed = healthSchema.parse(data);
      return {
        summary: {
          total: parsed.summary.total ?? parsed.sources.length,
          ok: parsed.summary.ok,
          warning: parsed.summary.warning,
          down: parsed.summary.down,
          off: parsed.summary.off,
        },
        sources: parsed.sources.map((s) => ({
          name: s.name,
          status: s.status,
          enabled: s.enabled !== false,
          ...(s.success !== undefined || s.empty !== undefined || s.errors !== undefined
            ? { counts: { success: s.success ?? 0, empty: s.empty ?? 0, errors: s.errors ?? 0 } }
            : {}),
          ...(s.lastSeen ? { lastSeen: new Date(s.lastSeen).toISOString() } : {}),
        })),
      };
    } catch {
      return null;
    }
  });
}

export async function videoAddons(signal?: AbortSignal): Promise<VideoAddon[]> {
  return Promise.all(
    getSettings().videoAddons.map(async (url) => {
      const id = addonId(url);
      const host = new URL(base(url)).host;
      try {
        const [m, health] = await Promise.all([manifest(url, signal), addonHealth(url, signal)]);
        noteExtensionSections(id, sectionsOf(extvideoCatalogs(m, id)));
        return {
          id,
          host,
          name: m.name,
          description: m.description ?? null,
          resources: resourcesOf(m),
          error: null,
          health,
        };
      } catch (e) {
        // Unreachable for now: what it declared is kept (a failure is not a removal).
        const error = (e as AppError).code === 'DESTINATION_REFUSED' ? 'private' : 'unreachable';
        return {
          id,
          host,
          name: null,
          description: null,
          resources: [],
          error,
          health: null,
        } as VideoAddon;
      }
    }),
  );
}

/**
 * Configured extensions that expose a generic `extvideo` catalog, with their server-side address.
 * Adult extensions are only listed in the account's full 18+ mode, the others outside it.
 */
export async function extensionCatalogAddons(
  signal?: AbortSignal,
): Promise<ExtensionCatalogAddon[]> {
  const settings = getSettings();
  const adultOnly = Boolean(settings.adultContent && settings.adultMode);
  const out: ExtensionCatalogAddon[] = [];
  // Each extension's sections are updated where they are read (never cleared first: menus
  // asking meanwhile would see none for a moment).
  await Promise.all(
    settings.videoAddons.map(async (url) => {
      const id = addonId(url);
      try {
        const m = await manifest(url, signal);
        const catalogs = extvideoCatalogs(m, id);
        noteExtensionSections(id, sectionsOf(catalogs));
        const adult = m.behaviorHints?.adult === true;
        if (catalogs.length && adult === adultOnly)
          out.push({ url, id, name: m.name, adult, catalogs });
      } catch {
        // Unreachable for now: what it declared is kept.
      }
    }),
  );
  // Extensions removed from the account no longer count.
  pruneExtensionSections(settings.videoAddons.map(addonId));
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Reads the extensions' sections before menus are rendered (see `PublicSettings`). */
export async function primeExtensionSections(signal?: AbortSignal) {
  await extensionCatalogAddons(signal);
  const settings = getSettings();
  return visibleExtensionSections(Boolean(settings.adultContent && settings.adultMode));
}

/** Adds an extension after reading its manifest (a wrong address is refused, not stored). */
export async function addVideoAddon(raw: string, signal?: AbortSignal) {
  const url = normalizeAddonUrl(raw);
  const list = getSettings().videoAddons;
  if (list.some((u) => addonId(u) === addonId(url))) return videoAddons(signal);
  if (list.length >= 20) throw new AppError('TOO_MANY_ADDONS', 'At most 20 video extensions', 400);
  let m: Manifest;
  try {
    if (!plausiblyPublic(url)) throw new AppError('DESTINATION_REFUSED', 'Private address', 403);
    m = await manifest(url, signal);
  } catch (e) {
    if ((e as AppError).code === 'DESTINATION_REFUSED')
      throw new AppError(
        'ADDON_PRIVATE',
        'This address is on the local network: allow it with BUNKO_VIDEO_ALLOWED_HOSTS',
        422,
      );
    throw new AppError('ADDON_UNREACHABLE', 'This manifest cannot be read', 422);
  }
  if (!resourcesOf(m).length)
    throw new AppError('ADDON_UNSUPPORTED', 'This extension offers no streams or subtitles', 422);
  updateSettings({ videoAddons: [...list, url] });
  return videoAddons(signal);
}

export async function removeVideoAddon(id: string, signal?: AbortSignal) {
  updateSettings({ videoAddons: getSettings().videoAddons.filter((u) => addonId(u) !== id) });
  return videoAddons(signal);
}

/** Ids an addon may know for one episode (or anime film), in the order addons usually prefer. */
export function episodeIds(anilistId: number, episode: number, film = false) {
  const ids = idsOfAnilist(anilistId);
  const movie = Boolean(film || ids?.type === 'MOVIE');
  // An OVA or special that is not a season of its own: asked by its own ids first. Its TMDB,
  // TVDB and IMDb ids are the parent show's, where it is one episode of season 0.
  if (
    !movie &&
    ids &&
    Math.max(ids.tvdbSeason ?? 0, ids.tmdbSeason ?? 0) < 1 &&
    (['OVA', 'SPECIAL'].includes(ids.type ?? '') || ids.tvdbSeason === 0 || ids.tmdbSeason === 0)
  ) {
    const out: { id: string; prefix: string; types: string[] }[] = [];
    if (ids.kitsu)
      out.push({
        id: `kitsu:${ids.kitsu}:${episode}`,
        prefix: 'kitsu',
        types: ['anime', 'series'],
      });
    out.push({ id: `anilist:${anilistId}:${episode}`, prefix: 'anilist', types: ['anime'] });
    if (ids.tmdb && ids.tmdbOffset !== undefined)
      out.push({
        id: `tmdb:${ids.tmdb}:0:${ids.tmdbOffset + episode}`,
        prefix: 'tmdb',
        types: ['series'],
      });
    if (ids.imdb && ids.tvdbOffset !== undefined)
      out.push({
        id: `${ids.imdb}:0:${ids.tvdbOffset + episode}`,
        prefix: 'tt',
        types: ['series'],
      });
    else if (ids.imdb && ids.tvdbSeason === null && !sharesImdb(ids))
      out.push({ id: `${ids.imdb}:1:${episode}`, prefix: 'tt', types: ['series'] });
    if (ids.mal) out.push({ id: `mal:${ids.mal}:${episode}`, prefix: 'mal', types: ['anime'] });
    return out;
  }
  const natural = movie ? null : naturalEpisode(anilistId, episode);
  // TMDB files some shows as one long season (every AniList season under season 1): there,
  // the season people use is the one sources understand (verified with TMDB-keyed addons).
  const shared =
    !movie && ids?.tmdb && ids.tmdbSeason !== null
      ? tmdbEntries(ids.tmdb).some(
          (e) =>
            e.anilist !== anilistId &&
            e.type !== 'MOVIE' &&
            e.tmdbSeason === ids.tmdbSeason &&
            (e.tvdbSeason ?? 1) >= 1,
        )
      : false;
  const tmdbAt = shared
    ? (natural ?? { season: ids?.tvdbSeason ?? ids?.tmdbSeason ?? 1, episode })
    : { season: ids?.tmdbSeason, episode };
  const out: { id: string; prefix: string; types: string[] }[] = [];
  if (movie) {
    // Anime films: movie-keyed addons expect IMDb/TMDB movie ids first (never `series` SxEy).
    const tmdbMovieId = ids?.tmdbMovie ?? ids?.tmdb ?? null;
    if (ids?.imdb) out.push({ id: ids.imdb, prefix: 'tt', types: ['movie'] });
    if (tmdbMovieId) out.push({ id: `tmdb:${tmdbMovieId}`, prefix: 'tmdb', types: ['movie'] });
    if (ids?.kitsu) {
      out.push({ id: `kitsu:${ids.kitsu}`, prefix: 'kitsu', types: ['movie', 'anime'] });
      out.push({ id: `kitsu:${ids.kitsu}:${episode}`, prefix: 'kitsu', types: ['anime', 'movie'] });
    }
    if (ids?.mal)
      out.push({ id: `mal:${ids.mal}:${episode}`, prefix: 'mal', types: ['anime', 'movie'] });
    out.push({
      id: `anilist:${anilistId}:${episode}`,
      prefix: 'anilist',
      types: ['anime', 'movie'],
    });
    return out;
  }
  if (ids?.kitsu)
    out.push({ id: `kitsu:${ids.kitsu}:${episode}`, prefix: 'kitsu', types: ['anime', 'series'] });
  // Before IMDb: an addon that knows TMDB ids numbers seasons the TMDB way, which the map gives
  // exactly, while an IMDb id carries the TVDB season. Without a known TMDB season, nothing is
  // guessed.
  if (ids?.tmdb && ids.tmdbSeason !== null)
    out.push({
      id: `tmdb:${ids.tmdb}:${tmdbAt.season}:${tmdbAt.episode}`,
      prefix: 'tmdb',
      types: ['series'],
    });
  if (ids?.imdb)
    out.push({
      id: natural
        ? `${ids.imdb}:${natural.season}:${natural.episode}`
        : `${ids.imdb}:${ids.tvdbSeason ?? 1}:${episode}`,
      prefix: 'tt',
      types: ['series'],
    });
  if (ids?.mal) out.push({ id: `mal:${ids.mal}:${episode}`, prefix: 'mal', types: ['anime'] });
  out.push({ id: `anilist:${anilistId}:${episode}`, prefix: 'anilist', types: ['anime'] });
  return out;
}
function supports(m: Manifest, id: { prefix: string; types: string[] }, wanted: Resource) {
  return m.resources.some((r) => {
    const name = typeof r === 'string' ? r : r.name;
    if (name !== wanted) return false;
    const types = (typeof r === 'string' ? undefined : r.types) ?? m.types;
    const prefixes = (typeof r === 'string' ? undefined : r.idPrefixes) ?? m.idPrefixes;
    return (
      id.types.some((t) => types.includes(t)) &&
      (prefixes
        ? prefixes.some((p) => p.startsWith(id.prefix) || id.prefix.startsWith(p))
        : id.prefix === 'tt')
    );
  });
}
export const subtitleSchema = z
  .object({ id: z.unknown().optional(), url: z.string(), lang: z.string().optional() })
  .passthrough();
const streamSchema = z
  .object({
    name: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    url: z.string().optional(),
    infoHash: z.string().optional(),
    externalUrl: z.string().optional(),
    subtitles: z.array(subtitleSchema).optional().catch(undefined),
    behaviorHints: z
      .object({
        notWebReady: z.boolean().optional(),
        proxyHeaders: z
          .object({ request: z.record(z.string(), z.unknown()).optional() })
          .passthrough()
          .optional(),
        filename: z.string().optional(),
      })
      .passthrough()
      .optional()
      .catch(undefined),
  })
  .passthrough();

/**
 * How a stream is labelled for each interface language: subtitled original (VOSTFR), dubbed
 * (VF) or several audio tracks (MULTI). Subtitled is checked first: "VOSTFR" also says "FR".
 */
const VERSIONS: Record<string, { sub: RegExp; dub: RegExp }> = {
  fr: {
    sub: /vostfr|subfrench|\bsub[\s._-]?fr(?:ench)?\b|\bst[\s._-]?fr\b/i,
    dub: /\bvf[fqi2]?\b|truefrench|\bfrench\b|fran[cç]ais|🇫🇷/i,
  },
  en: {
    sub: /\beng(?:lish)?[\s._-]?sub(?:bed|s)?\b|\bsub(?:bed|s)?[\s._-]?eng(?:lish)?\b/i,
    dub: /\beng(?:lish)?\b|🇬🇧|🇺🇸/i,
  },
  es: {
    sub: /\bvose\b|subtitulad[oa]|\bsub[\s._-]?esp?\b/i,
    dub: /castellano|latino|espa[nñ]ol|spanish|🇪🇸|🇲🇽/i,
  },
  de: {
    sub: /\bomu\b|\bger(?:man)?[\s._-]?sub(?:bed|s)?\b|untertitel/i,
    dub: /german|deutsch|\bger\b|🇩🇪/i,
  },
  it: {
    sub: /\bsub[\s._-]?ita\b|\bita[\s._-]?sub\b|sottotitol/i,
    dub: /italian|italiano|\bita\b|🇮🇹/i,
  },
};
/** Original audio without a known subtitle language (raw, Japanese…). */
const ORIGINAL = /\b(?:vo|raw|jap(?:anese)?|jpn)\b|🇯🇵/i;
/**
 * Version of a stream for one interface language, read from its labels: an estimate (release
 * names are not verified tracks). `other` = another language's sub or dub, `vo` = original
 * audio without known subtitles, null = nothing said.
 */
export function versionOf(text: string, language: string) {
  return streamVersion(text, language).version;
}

export function streamVersion(
  text: string,
  language: string,
  declared?: unknown,
): Pick<VideoStream, 'version' | 'versionLanguage' | 'versionMode'> {
  const detected = (code: string, mode: 'sub' | 'dub') => ({
    version: code === language ? mode : ('other' as const),
    versionLanguage: code,
    versionMode: mode,
  });
  let explicit = typeof declared === 'string' ? languageOf(declared) : null;
  for (const line of text.split('\n')) {
    if (/\b(?:multi|dual(?:[\s._-]?audio)?|(?<!web[ ._-])dl)\b/i.test(line))
      return { version: 'multi' };
    const sub = line.match(/\b(en|fr|es|de|it)[\s._-]?subs?\b|\bsubs?[\s._-]?(en|fr|es|de|it)\b/i);
    if (sub) return detected((sub[1] ?? sub[2]).toLowerCase(), 'sub');
    for (const [code, patterns] of Object.entries(VERSIONS))
      if (patterns.sub.test(line)) return detected(code, 'sub');
    for (const [code, patterns] of Object.entries(VERSIONS))
      if (patterns.dub.test(line)) return detected(code, 'dub');
    const code =
      line.match(/(?:^|[\s[(|·])(EN|FR|DE|IT|ES)(?=$|[\s\])|·])/) ??
      line.match(/^\s*\[?(en|fr|de|it|es)\]?\s*$/i);
    if (code) explicit ??= code[1].toLowerCase();
    if (ORIGINAL.test(line)) return { version: 'vo', versionLanguage: explicit };
  }
  if (/\bsub(?:bed)?\b/i.test(text)) return detected(explicit ?? 'en', 'sub');
  if (explicit || /\bdub(?:bed)?\b/i.test(text)) return detected(explicit ?? 'en', 'dub');
  return { version: null };
}
export function qualityOf(text: string) {
  if (/\b(?:2160p|4k|uhd)\b/i.test(text)) return 2160;
  if (/\b(?:1440p|2k|qhd)\b/i.test(text)) return 1440;
  const m = /\b(1080|720|576|480|360)p\b/i.exec(text);
  return m ? Number(m[1]) : null;
}
/** Codecs most browsers cannot decode (Safari and some Chromium builds aside). */
const HEAVY_CODEC = /\b(?:hevc|[xh][\s.]?265)\b/i;

/** Whether a stream address points to an HLS playlist (directly or through a manifest proxy). */
export function isHlsStreamUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return /\.m3u8(\?|$)/i.test(raw);
  }
  if (/\.m3u8$/i.test(url.pathname)) return true;
  if (/\/proxy\/(?:manifest|hls|fixaudio)(?:\/|$)/i.test(url.pathname)) return true;
  for (const value of url.searchParams.values()) {
    if (!/^https?:\/\//i.test(value)) continue;
    try {
      if (/\.m3u8$/i.test(new URL(value).pathname)) return true;
    } catch {
      /* ignore malformed parameter */
    }
  }
  return false;
}

/** A relay supplies request headers that a browser cannot send on its own. */
export function browserReady(text: string, notWebReady: boolean | undefined, relayed: boolean) {
  return (!notWebReady || relayed) && !HEAVY_CODEC.test(text);
}

export function subtitleOf(
  s: z.infer<typeof subtitleSchema>,
  source: string,
): VideoSubtitle | null {
  if (!plausiblyPublic(s.url)) return null;
  return {
    id: createHash('sha1').update(s.url).digest('hex').slice(0, 12),
    lang: languageOf(s.lang),
    source,
    url: subtitlePath({ url: s.url }),
  };
}

/**
 * One extension endpoint. Stream lists get 35 s: aggregating extensions ask many sources and
 * commonly answer in 10–20 s (the browser waits 30 s). Other endpoints keep 8 s.
 */
const STREAM_TIMEOUT_MS = 35_000;
function addonJson(url: string, path: string, signal?: AbortSignal, timeoutMs = 8000) {
  return safeJson(`${base(url)}${path}`, {
    timeoutMs,
    signal: AbortSignal.any([AbortSignal.timeout(timeoutMs + 2000), ...(signal ? [signal] : [])]),
    allowConfiguredHosts: true,
  });
}
/** A slow answer is not a broken extension: it is not put to rest for it. */
const isTimeout = (error: unknown) =>
  (error as { code?: string }).code === 'STREAM_TIMEOUT' ||
  ['TimeoutError', 'AbortError'].includes((error as Error)?.name);

/**
 * An extension that failed is left out for a while (30 s, doubling up to 10 min) instead of
 * making every episode wait for its timeout again. Per account: each has its own addresses.
 */
const resting = new Map<string, { failures: number; until: number }>();
const restKey = (url: string) => `${tenantId()}:${addonId(url)}`;
function isResting(url: string, now = Date.now()) {
  const state = resting.get(restKey(url));
  return Boolean(state && state.until > now);
}
function noteResult(url: string, ok: boolean, now = Date.now()) {
  const key = restKey(url);
  if (ok) {
    resting.delete(key);
    return;
  }
  const failures = (resting.get(key)?.failures ?? 0) + 1;
  resting.set(key, { failures, until: now + Math.min(600_000, 30_000 * 2 ** (failures - 1)) });
}
export const resetAddonRest = () => resting.clear();

/** Recent episode lookups (10 min): reopening or coming back to an episode is instant. */
const recent = new Map<string, { at: number; value: Promise<VideoStreams> }>();
const RECENT_MS = 10 * 60_000;
export const resetStreamCache = () => recent.clear();
const idPath = (id: string) => encodeURIComponent(id).replaceAll('%3A', ':');

/**
 * Streams of one episode from every extension that knows it, with the subtitles the subtitle
 * extensions have for it. Order: the preferred version in the interface language (subtitled or
 * dubbed), then what the browser can play, then the quality that plays best (1080p, 720p, 4K).
 */
export async function episodeStreams(
  anilistId: number,
  episode: number,
  language: string,
  signal?: AbortSignal,
  film = false,
  subtitlesOnly = false,
  kind: VideoKind = 'anime',
) {
  await ensureAnimeIds();
  void signal;
  return remembered(episodeIds(anilistId, episode, film), language, subtitlesOnly, kind);
}
/**
 * Series and films (TMDB): addons know them by IMDb id or by TMDB id (`tmdb:1399:1:2`), with the
 * TMDB season and episode. IMDb first, the id most addons know.
 */
export async function titleStreams(
  title: { imdb: string | null; tmdb: number | null },
  target: { season: number; episode: number } | null,
  language: string,
  signal?: AbortSignal,
  subtitlesOnly = false,
  kind: VideoKind = target ? 'series' : 'movies',
) {
  const at = target ? `:${target.season}:${target.episode}` : '';
  const types = [target ? 'series' : 'movie'];
  const ids = [
    ...(title.imdb ? [{ id: `${title.imdb}${at}`, prefix: 'tt', types }] : []),
    ...(title.tmdb ? [{ id: `tmdb:${title.tmdb}${at}`, prefix: 'tmdb', types }] : []),
  ];
  void signal;
  return remembered(ids, language, subtitlesOnly, kind);
}

/**
 * `subtitlesOnly`: what the subtitle extensions have for it, without asking for streams (an
 * episode played from the media server, offered the extensions' subtitles beside its own).
 */
function remembered(
  ids: { id: string; prefix: string; types: string[] }[],
  uiLanguage: string,
  subtitlesOnly: boolean,
  kind: VideoKind,
): Promise<VideoStreams> {
  const settings = getSettings();
  const { language, audio } = videoPreference(settings, kind, uiLanguage);
  const key = [
    tenantId(),
    subtitlesOnly ? 'subtitles' : 'all',
    ids.map((i) => i.id).join(','),
    language,
    audio,
    settings.videoAnyLanguage,
    settings.videoAddons.map(addonId).join(','),
  ].join('|');
  const now = Date.now();
  for (const [k, v] of recent) if (now - v.at > RECENT_MS) recent.delete(k);
  const hit = recent.get(key);
  if (hit) return hit.value;
  // Not tied to the first caller's request: a second caller may still want the answer.
  const value = streamsFor(ids, language, audio, subtitlesOnly).catch((error) => {
    recent.delete(key);
    throw error;
  });
  // Only complete answers are kept: after a failed or empty lookup, asking again asks again.
  void value.then(
    (r) => {
      if (r.errors.length || (!subtitlesOnly && !r.streams.length)) recent.delete(key);
    },
    () => undefined,
  );
  recent.set(key, { at: now, value });
  if (recent.size > 200) recent.delete(recent.keys().next().value!);
  return value;
}

const subtitleRank = (lang: string | null, language: string) =>
  lang === language ? 0 : lang === 'en' ? 1 : lang ? 2 : 3;

const QUALITY_RANK: Record<number, number> = {
  2160: 0,
  1440: 1,
  1080: 2,
  720: 3,
  576: 4,
  480: 4,
  360: 5,
};

async function streamsFor(
  ids: { id: string; prefix: string; types: string[] }[],
  language: string,
  audio: VideoPreference['audio'],
  subtitlesOnly = false,
): Promise<VideoStreams> {
  const started = performance.now();
  const errors: string[] = [];
  let skipped = 0;
  const settings = getSettings();
  const subtitles: VideoSubtitle[] = [];
  const lists = await Promise.all(
    settings.videoAddons.map(async (url) => {
      if (isResting(url)) {
        skipped++;
        errors.push(new URL(base(url)).host);
        return [];
      }
      let m: Manifest;
      try {
        m = await manifest(url);
      } catch {
        noteResult(url, false);
        errors.push(new URL(base(url)).host);
        return [];
      }
      const ask = async (wanted: Resource) => {
        const candidates = ids.filter((i) => supports(m, i, wanted));
        if (!candidates.length) return null;
        const limit = wanted === 'stream' ? 2 : 1;
        let last: unknown = null;
        for (const id of candidates.slice(0, limit)) {
          const type = id.types.find((t) => m.types.includes(t)) ?? id.types[0];
          const data = await addonJson(
            url,
            `/${wanted}/${type}/${idPath(id.id)}.json`,
            undefined,
            wanted === 'stream' ? STREAM_TIMEOUT_MS : 10_000,
          );
          last = data;
          if (wanted !== 'stream') return data;
          const streams = (data as { streams?: unknown[] } | null)?.streams;
          if (Array.isArray(streams) && streams.length > 0) return data;
        }
        return last;
      };
      const [streamData, subtitleData] = await Promise.all([
        (subtitlesOnly ? Promise.resolve(null) : ask('stream')).then(
          (data) => {
            if (!subtitlesOnly) noteResult(url, true);
            return data;
          },
          (error) => {
            if (!isTimeout(error)) noteResult(url, false);
            errors.push(m.name);
            return null;
          },
        ),
        ask('subtitles').catch(() => null),
      ]);
      const found = z
        .object({ subtitles: z.array(subtitleSchema).catch([]) })
        .safeParse(subtitleData ?? {});
      if (found.success)
        for (const s of found.data.subtitles) {
          const sub = subtitleOf(s, m.name);
          if (sub) subtitles.push(sub);
        }
      if (!streamData) return [];
      const parsed = z
        .object({ streams: z.array(z.unknown()).default([]) })
        .passthrough()
        .safeParse(streamData);
      if (!parsed.success) {
        errors.push(m.name);
        return [];
      }
      return parsed.data.streams.flatMap((raw): VideoStream[] => {
        const item = streamSchema.safeParse(raw);
        if (!item.success) return [];
        const s = item.data;
        const text = [s.name, s.title, s.description, s.behaviorHints?.filename]
          .filter(Boolean)
          .join('\n');
        // Links into a private network are never offered (the relay would refuse them anyway).
        const web = s.url && plausiblyPublic(s.url) ? s.url : null;
        if (s.url && !web) return [];
        const kind: VideoStream['kind'] = web
          ? isHlsStreamUrl(web)
            ? 'hls'
            : 'direct'
          : s.infoHash
            ? 'torrent'
            : 'external';
        const headers = safeHeaders(s.behaviorHints?.proxyHeaders?.request);
        const detected = streamVersion(text, language, s.lang ?? s.language);
        const { version } = detected;
        return [
          {
            id: createHash('sha1')
              .update(`${m.name}|${web ?? s.infoHash ?? s.externalUrl ?? text}`)
              .digest('hex')
              .slice(0, 16),
            addon: m.name,
            name: s.name ?? m.name,
            title: s.title ?? s.description ?? '',
            kind,
            // A stream that needs headers, or that lives on a service the administrator allowed
            // on the local network, only plays through Bunko.
            url: web && !headers && onPublicInternet(web) ? web : null,
            relayUrl: web ? relayPath({ url: web, headers }) : null,
            externalUrl: s.externalUrl && plausiblyPublic(s.externalUrl) ? s.externalUrl : null,
            preferred: version === 'sub' || version === 'dub' || version === 'multi',
            autoplay: false,
            ...detected,
            quality: qualityOf(text),
            webReady: browserReady(text, s.behaviorHints?.notWebReady, Boolean(web && headers)),
            subtitles: (s.subtitles ?? [])
              .map((sub) => subtitleOf(sub, m.name))
              .filter((sub): sub is VideoSubtitle => sub !== null),
          },
        ];
      });
    }),
  );
  const order = versionOrder(audio);
  // A VO with a matching subtitle file is also a subtitled version.
  const withSubtitles = (s: VideoStream) =>
    subtitles.some((x) => x.lang === language) || s.subtitles.some((x) => x.lang === language);
  const group = (s: VideoStream) =>
    audio === 'vo' && s.version === 'vo'
      ? -1
      : s.version === 'vo' && withSubtitles(s)
        ? order.sub
        : s.version === 'sub' || s.version === 'dub' || s.version === 'multi'
          ? order[s.version]
          : withSubtitles(s)
            ? 3
            : s.version === 'vo'
              ? 4
              : s.version === null
                ? 5
                : 6;
  const rank = (s: VideoStream) => [
    group(s),
    s.kind === 'direct' || s.kind === 'hls' ? 0 : 1,
    s.webReady ? 0 : 1,
    s.quality ? (QUALITY_RANK[s.quality] ?? 5) : 5,
  ];
  const seen = new Set<string>();
  const streams = lists
    .flat()
    .filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    })
    .map((s) => ({ s, r: rank(s) }))
    // Stable: equal streams keep the addon's own order.
    .sort((a, b) => {
      const i = a.r.findIndex((v, k) => v !== b.r[k]);
      return i === -1 ? 0 : a.r[i] - b.r[i];
    })
    // Started without asking: the chosen version, or a VO with subtitles in the playback
    // language; other languages only when the user allows them.
    .map(({ s, r }) => ({
      ...s,
      autoplay: r[1] === 0 && (r[0] <= 3 || settings.videoAnyLanguage),
    }));
  const subSeen = new Set<string>();
  const sortedSubtitles = subtitles
    .filter((s) => (subSeen.has(s.id) ? false : (subSeen.add(s.id), true)))
    // The playback language, then English, then the rest: a short menu, not 40 languages.
    .sort((a, b) => subtitleRank(a.lang, language) - subtitleRank(b.lang, language))
    .slice(0, 20);
  const playable = streams.filter((s) => s.kind === 'direct' || s.kind === 'hls').length;
  console.log(
    `[bunko] video sources: ${Math.round(performance.now() - started)} ms, ${settings.videoAddons.length} extensions (${errors.length} failed${skipped ? `, ${skipped} resting` : ''}), ${streams.length} streams (${playable} playable), ${sortedSubtitles.length} subtitles`,
  );
  return { streams, subtitles: sortedSubtitles, errors };
}
