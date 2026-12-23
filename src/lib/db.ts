import { chapterVolume } from './chapter-volume';
import { AppError } from './errors';
import { sourceUploadDate, type SourceChapter } from './source-chapters';
import { adultResolver, automaticMedia } from './adult';
import { storedCover, deleteStoredCoverFile } from './stored-covers';
import { wakeWorker } from './worker-events';
import Database from 'better-sqlite3';
import { DEFAULT_TIERS } from '@/domain/tiers';
import { coverContext } from './cover-state';
import { activeSourceMatch, SOURCE_MATCH_RETRY_MS } from './source-match-state';
import { matchKavita, kavitaPresence, kavitaMatcher } from './kavita-index';
import { existsSync, mkdirSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { getSettings, decrypt } from './settings';
import { sourceServerKey, sourceConnectionKey } from './source-server';
import { migrateV14 } from './source-ledger-migration';
import { projectStock, type StockImport, stockContext } from './owned-stock';
import { applyKavitaMap, parseKavitaMap } from './kavita-map';
import { isServerWorkId } from '@/domain/providers';
import { integrationLinks } from './integration-links';
import { env } from './env';
import { kavitaLibraryClassification } from './library-kinds';
import { tenantId, tenantPath, tenantState } from './tenant-context';
import { accountsDb, tenantExists } from './accounts-store';
import type {
  DownloadBatch,
  SourceMatch,
  TrackedMedia,
  TrackRequest,
  UnifiedMedia,
  SourceLinkStatus,
  CoverChoice,
} from '@/types/shared';
/**
 * Every SQL statement resolves its tenant folder. The account and symlink checks (one accounts
 * query, two filesystem calls) are kept for two seconds instead of repeated per statement; a
 * deleted account is forgotten at once by `closeTenant`.
 */
const tenantChecks = new Map<number, { folder: string; at: number }>();
export function dataDir(): string {
  const id = tenantId();
  const known = tenantChecks.get(id);
  if (known && Date.now() - known.at < 2000) return known.folder;
  if (!tenantExists(id)) throw new AppError('UNAUTHORIZED', 'Account has been deleted', 401);
  const folder = tenantPath(id);
  for (const part of [path.dirname(folder), folder])
    if (existsSync(part) && lstatSync(part).isSymbolicLink())
      throw new Error('Tenant directory must not be a symlink');
  tenantChecks.set(id, { folder, at: Date.now() });
  return folder;
}
const connections = new Map<string, Database.Database>();
export function db(): Database.Database {
  accountsDb();
  const folder = dataDir();
  const existing = connections.get(folder);
  if (existing?.open) return existing;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const legacy = path.join(/* turbopackIgnore: true */ folder, 'kaviseerr.db');
  const connection = new Database(existsSync(legacy) ? legacy : path.join(folder, 'bunko.db'));
  try {
    connection.pragma('journal_mode = WAL');
    connection.pragma('recursive_triggers = ON');
    connection.pragma('synchronous = NORMAL');
    connection.pragma('cache_size = -16384');
    connection.pragma('temp_store = MEMORY');
    connection.pragma('foreign_keys = ON');
    connection.pragma('busy_timeout = 5000');
    connection.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tracked_media (
      id INTEGER PRIMARY KEY, anilist_id INTEGER, mangadex_id TEXT, title TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('MANGA','NOVEL','ANIME')), cover_url TEXT,
      kavita_series_id INTEGER, auto_download INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, media_json TEXT NOT NULL, sources_json TEXT NOT NULL DEFAULT '[]');
    CREATE UNIQUE INDEX IF NOT EXISTS tracked_anilist ON tracked_media(anilist_id) WHERE anilist_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS tracked_mangadex ON tracked_media(mangadex_id) WHERE mangadex_id IS NOT NULL;
    CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts USING fts5(title, alt_titles,
      source_id UNINDEXED, source_name UNINDEXED, source_manga_id UNINDEXED,
      thumbnail_url UNINDEXED, lang UNINDEXED, manga_url UNINDEXED, tokenize='unicode61 remove_diacritics 2');
    CREATE TABLE IF NOT EXISTS catalog_keys (id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, source_manga_id TEXT NOT NULL, UNIQUE(source_id, source_manga_id));
    INSERT OR IGNORE INTO catalog_keys(id,source_id,source_manga_id) SELECT rowid,source_id,source_manga_id FROM catalog_fts;
    CREATE TABLE IF NOT EXISTS download_batches (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS worker_lock (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, expires_at INTEGER NOT NULL);

  `);
    migrateV2(connection);
    migrateV3(connection);
    migrateV4(connection);
    migrateV5(connection);
    migrateV6(connection);
    migrateV7(connection);
    connection.exec(`
    CREATE TABLE IF NOT EXISTS source_flags (id TEXT PRIMARY KEY, nsfw INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS update_chapters_chapter ON update_chapters(chapter_id);
    CREATE INDEX IF NOT EXISTS update_entries_tracked ON update_entries(tracked_id);
    CREATE TABLE IF NOT EXISTS observation_dates (
      tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE, chapter_id INTEGER NOT NULL,
      at TEXT NOT NULL, PRIMARY KEY(tracked_id,chapter_id));
    CREATE TABLE IF NOT EXISTS chapter_releases (
      id TEXT PRIMARY KEY, released_at TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS chapter_releases_date ON chapter_releases(released_at DESC,id DESC);
    -- One work's releases by identity (its sheet, every per-work refresh) without a table scan.
    CREATE INDEX IF NOT EXISTS chapter_releases_media_id ON chapter_releases(json_extract(payload,'$.media.id'));
    CREATE INDEX IF NOT EXISTS chapter_releases_media_anilist ON chapter_releases(json_extract(payload,'$.media.anilistId'));
    CREATE INDEX IF NOT EXISTS chapter_releases_media_mangadex ON chapter_releases(json_extract(payload,'$.media.mangadexId'));
    -- Volume and Royal Road releases count in every work's progress: a handful among thousands.
    CREATE INDEX IF NOT EXISTS chapter_releases_progress ON chapter_releases(released_at)
      WHERE json_extract(payload,'$.unit')='volume' OR json_extract(payload,'$.provider')='royalroad';
    CREATE TABLE IF NOT EXISTS metadata_cache (
      key TEXT PRIMARY KEY, payload TEXT NOT NULL, bytes INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, attempted_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS image_cache (
      key TEXT PRIMARY KEY, bytes INTEGER NOT NULL, accessed_at INTEGER NOT NULL,
      attempted_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chapter_labels (
      namespace TEXT NOT NULL, chapter_id INTEGER NOT NULL, payload TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY(namespace,chapter_id));
    CREATE INDEX IF NOT EXISTS chapter_labels_age ON chapter_labels(at);
    CREATE TABLE IF NOT EXISTS resolved_covers (
      tracked_id INTEGER PRIMARY KEY REFERENCES tracked_media(id) ON DELETE CASCADE,
      context TEXT NOT NULL, url TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0);
  `);
    connection.exec(`CREATE TABLE IF NOT EXISTS kavita_cover_status (
    tracked_id INTEGER PRIMARY KEY REFERENCES tracked_media(id) ON DELETE CASCADE,
    context TEXT NOT NULL, hash TEXT NOT NULL, series_id INTEGER NOT NULL,
    state TEXT NOT NULL, error TEXT);
    CREATE TABLE IF NOT EXISTS stored_covers (
    tracked_id INTEGER PRIMARY KEY REFERENCES tracked_media(id) ON DELETE CASCADE,
    context TEXT NOT NULL, hash TEXT NOT NULL, mime TEXT NOT NULL, filename TEXT NOT NULL,
    origin_url TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS adult_identity_edges (
      identity TEXT NOT NULL, alias TEXT NOT NULL, PRIMARY KEY(identity,alias));
    CREATE TABLE IF NOT EXISTS adult_overrides (
      identity TEXT PRIMARY KEY, adult INTEGER NOT NULL CHECK(adult IN (0,1)), revision INTEGER NOT NULL, automatic INTEGER NOT NULL CHECK(automatic IN (0,1)));
    CREATE TABLE IF NOT EXISTS write_versions (domain TEXT PRIMARY KEY, version INTEGER NOT NULL);
    INSERT OR IGNORE INTO write_versions VALUES('library',0),('series',0),('settings',0),('linkage',0),('batches',0),('releases',0);`);
    connection.exec(`CREATE INDEX IF NOT EXISTS image_cache_lru ON image_cache(accessed_at,key);
    CREATE TABLE IF NOT EXISTS cache_usage (name TEXT PRIMARY KEY, bytes INTEGER NOT NULL, entries INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reader_progress (
      media_id TEXT NOT NULL, chapter_id INTEGER NOT NULL, number REAL, page INTEGER NOT NULL,
      page_count INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(media_id,chapter_id));
    CREATE INDEX IF NOT EXISTS reader_progress_latest ON reader_progress(media_id,updated_at DESC);
    CREATE TABLE IF NOT EXISTS media_grabs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, media_id TEXT NOT NULL, title TEXT NOT NULL,
      cover_url TEXT, service TEXT NOT NULL, release_title TEXT NOT NULL, size INTEGER,
      created_at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS continue_items (
      media_id TEXT PRIMARY KEY, media_json TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
      href TEXT NOT NULL, position REAL, updated_at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);
    -- Live TV was removed: its per-account tables and settings go.
    DROP TABLE IF EXISTS live_favorites;
    DROP TABLE IF EXISTS live_playlist;
    DELETE FROM settings WHERE key IN ('liveEnabled','liveMode','liveCountries','livePlaylistUrl','liveGuideUrls');
    CREATE TABLE IF NOT EXISTS book_progress (
      media_id TEXT NOT NULL, file_key TEXT NOT NULL, part INTEGER NOT NULL, offset REAL NOT NULL,
      fraction REAL NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(media_id,file_key));
    CREATE TABLE IF NOT EXISTS video_positions (
      key TEXT PRIMARY KEY, seconds REAL NOT NULL, duration REAL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reader_chapters (
      namespace TEXT NOT NULL, chapter_id INTEGER NOT NULL, payload TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY(namespace,chapter_id));
    CREATE INDEX IF NOT EXISTS reader_chapters_age ON reader_chapters(at);
    CREATE TABLE IF NOT EXISTS reader_archives (
      chapter_id INTEGER PRIMARY KEY, namespace TEXT NOT NULL, filename TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reader_archives_manga ON reader_archives(namespace,json_extract(payload,'$.manga.id'));
    CREATE INDEX IF NOT EXISTS reader_chapters_manga ON reader_chapters(namespace,json_extract(payload,'$.mangaId'));`);
    for (const table of ['image_cache', 'metadata_cache']) {
      connection
        .prepare(
          `INSERT OR IGNORE INTO cache_usage SELECT ?,COALESCE(SUM(bytes),0),COUNT(*) FROM ${table}`,
        )
        .run(table);
      connection.exec(`CREATE TRIGGER IF NOT EXISTS usage_${table}_INSERT AFTER INSERT ON ${table} BEGIN
        UPDATE cache_usage SET bytes=bytes+NEW.bytes,entries=entries+1 WHERE name='${table}'; END;
      CREATE TRIGGER IF NOT EXISTS usage_${table}_UPDATE AFTER UPDATE OF bytes ON ${table} BEGIN
        UPDATE cache_usage SET bytes=bytes+NEW.bytes-OLD.bytes WHERE name='${table}'; END;
      CREATE TRIGGER IF NOT EXISTS usage_${table}_DELETE AFTER DELETE ON ${table} BEGIN
        UPDATE cache_usage SET bytes=bytes-OLD.bytes,entries=entries-1 WHERE name='${table}'; END;`);
    }
    migrateV8(connection);
    migrateV9(connection);
    migrateV10(connection);
    migrateV11(connection);
    migrateV12(connection);
    migrateV13(connection);
    migrateV14(connection, () => {
      const read = (key: string, environment: string, secret = false) => {
        const row = connection.prepare('SELECT value FROM settings WHERE key=?').get(key) as
          { value: string } | undefined;
        return row
          ? secret
            ? decrypt(row.value)
            : JSON.parse(row.value)
          : tenantId() === 1
            ? (process.env[environment] ?? env(environment) ?? '')
            : '';
      };
      return sourceConnectionKey({
        suwayomiUrl: read('suwayomiUrl', 'SUWAYOMI_URL'),
        suwayomiUsername: read('suwayomiUsername', 'SUWAYOMI_USERNAME'),
        suwayomiPassword: read('suwayomiPassword', 'SUWAYOMI_PASSWORD', true),
      });
    });
    migrateV15(connection);
    migrateV16(connection);
    migrateV17(connection);
    migrateV18(connection);
    migrateV19(connection);
    migrateV20(connection);
    migrateV21(connection);
    migrateV22(connection);
    migrateV23(connection);
    migrateV24(connection);
    migrateV25(connection);
    migrateV26(connection);
    migrateV27(connection);
    migrateV28(connection);
    migrateV29(connection);
    migrateV30(connection);
    migrateV31(connection);
    migrateV32(connection);
    migrateV33(connection);
    migrateV34(connection);
    migrateV35(connection);
    // Heal any self-referential work_links rows that could hide a root work from the library.
    connection.exec('DELETE FROM work_links WHERE member = root');
    // Replace older trigger definitions atomically: every route bundle observes settings writes.
    const versionConnection = connection;
    connection.transaction(() => {
      versionConnection.exec(
        "INSERT OR IGNORE INTO write_versions VALUES('content',0),('progress',0),('identities',0)",
      );
      const progressColumns = new Set([
        'last_read',
        'last_read_at',
        'volume_read',
        'progress_checked',
      ]);
      const contentChanged = (
        versionConnection.pragma('table_info(tracked_media)') as { name: string }[]
      )
        .filter((c) => !progressColumns.has(c.name))
        .map((c) => `OLD."${c.name}" IS NOT NEW."${c.name}"`)
        .join(' OR ');
      for (const table of [
        'tracked_media',
        'reader_progress',
        'source_flags',
        'adult_identity_edges',
        'adult_overrides',
        'chapter_releases',
        'source_links',
        'integration_links',
        'imported_chapters',
        'observed_chapters',
        'observation_dates',
        'resolved_covers',
        'stored_covers',
        'kavita_cover_status',
        'kavita_series',
        'settings',
        'download_batches',
      ]) {
        for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
          const domain =
            table === 'chapter_releases'
              ? 'releases'
              : table === 'download_batches'
                ? 'batches'
                : table === 'kavita_series'
                  ? 'series'
                  : table === 'settings'
                    ? 'settings'
                    : table === 'tracked_media' || table === 'integration_links'
                      ? 'linkage'
                      : null;
          versionConnection.exec(`DROP TRIGGER IF EXISTS version_${table}_${operation}; CREATE TRIGGER version_${table}_${operation}
        AFTER ${operation} ON ${table} BEGIN
        ${['download_batches'].includes(table) ? '' : "UPDATE write_versions SET version=version+1 WHERE domain='library';"}
        ${domain ? `UPDATE write_versions SET version=version+1 WHERE domain='${domain}' ${table === 'tracked_media' && operation === 'UPDATE' ? "AND (OLD.anilist_id IS NOT NEW.anilist_id OR OLD.mangadex_id IS NOT NEW.mangadex_id OR OLD.kavita_series_id IS NOT NEW.kavita_series_id OR OLD.kavita_manual IS NOT NEW.kavita_manual OR json_extract(OLD.media_json,'$.id') IS NOT json_extract(NEW.media_json,'$.id'))" : ''};` : ''}
        ${
          !['chapter_releases', 'reader_progress', 'download_batches'].includes(table)
            ? `UPDATE write_versions SET version=version+1 WHERE domain='content' ${table === 'tracked_media' && operation === 'UPDATE' ? `AND (${contentChanged})` : ''};`
            : ''
        }
        ${
          // Work identities (18+ resolution): aliases, decisions, and identity fields of works.
          ['adult_identity_edges', 'adult_overrides'].includes(table) ||
          (table === 'tracked_media' && operation !== 'UPDATE')
            ? "UPDATE write_versions SET version=version+1 WHERE domain='identities';"
            : table === 'tracked_media'
              ? `UPDATE write_versions SET version=version+1 WHERE domain='identities' AND (OLD.anilist_id IS NOT NEW.anilist_id OR OLD.mangadex_id IS NOT NEW.mangadex_id OR OLD.kavita_series_id IS NOT NEW.kavita_series_id OR OLD.sources_json IS NOT NEW.sources_json OR json_extract(OLD.media_json,'$.id') IS NOT json_extract(NEW.media_json,'$.id') OR json_extract(OLD.media_json,'$.anilistId') IS NOT json_extract(NEW.media_json,'$.anilistId') OR json_extract(OLD.media_json,'$.mangadexId') IS NOT json_extract(NEW.media_json,'$.mangadexId') OR json_extract(OLD.media_json,'$.mangaUpdatesId') IS NOT json_extract(NEW.media_json,'$.mangaUpdatesId'));`
              : ''
        }
        ${
          table === 'reader_progress' || (table === 'tracked_media' && operation === 'UPDATE')
            ? `UPDATE write_versions SET version=version+1 WHERE domain='progress' ${table === 'tracked_media' ? 'AND (OLD.last_read IS NOT NEW.last_read OR OLD.last_read_at IS NOT NEW.last_read_at OR OLD.volume_read IS NOT NEW.volume_read)' : ''};`
            : ''
        }
        END;`);
        }
      }
    })();
    connections.set(folder, connection);
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}
export function closeTenant(id: number) {
  tenantChecks.delete(id);
  // A recreated account restarts its versions: never serve the previous one's library.
  trackedSnapshots.delete(id);
  singleSnapshots.delete(id);
  const folder = tenantPath(id);
  connections.get(folder)?.close();
  connections.delete(folder);
}
const prepared = new WeakMap<Database.Database, Map<string, Database.Statement>>();
/** Reuse SQL bytecode in hot paths. Statements belong to this module's lazy connection. */
export function statement(sql: string): Database.Statement {
  const database = db();
  let statements = prepared.get(database);
  if (!statements) prepared.set(database, (statements = new Map()));
  let value = statements.get(sql);
  if (!value) {
    value = database.prepare(sql);
    statements.set(sql, value);
  }
  return value;
}
export function writeVersion(domain = 'library'): number {
  return (
    statement('SELECT version FROM write_versions WHERE domain=?').get(domain) as {
      version: number;
    }
  ).version;
}
/** Transactional, repeatable migration; never resets a newer schema version. */
export function migrateV2(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 2) return;
    const columns = new Set(
      (database.prepare('PRAGMA table_info(tracked_media)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    for (const [name, definition] of Object.entries({
      status: "TEXT NOT NULL DEFAULT 'READING'",
      last_read: 'REAL',
      last_read_at: 'TEXT',
      released: 'REAL',
      progress_checked: 'INTEGER NOT NULL DEFAULT 0',
    }))
      if (!columns.has(name))
        database.exec(`ALTER TABLE tracked_media ADD COLUMN ${name} ${definition}`);
    database.exec(`
      CREATE TABLE IF NOT EXISTS imported_chapters (
        chapter_id INTEGER PRIMARY KEY, tracked_id INTEGER REFERENCES tracked_media(id) ON DELETE SET NULL,
        media_json TEXT NOT NULL, number REAL, source_id TEXT, source_name TEXT, imported_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS imported_tracked ON imported_chapters(tracked_id, number);
      CREATE TABLE IF NOT EXISTS source_health (source_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS observed_chapters (
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        chapter_id INTEGER NOT NULL, number REAL, source_id TEXT NOT NULL, source_name TEXT NOT NULL,
        PRIMARY KEY(tracked_id, chapter_id));
      CREATE TABLE IF NOT EXISTS update_entries (
        id INTEGER PRIMARY KEY, tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL, source_name TEXT NOT NULL, detected_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS update_chapters (
        entry_id INTEGER NOT NULL REFERENCES update_entries(id) ON DELETE CASCADE,
        chapter_id INTEGER NOT NULL, number REAL, batch_id TEXT,
        PRIMARY KEY(entry_id, chapter_id));
      PRAGMA user_version = 2;
    `);
  })();
}
/** Add local engine and Kavita index storage without touching existing imports/files. */
export function migrateV3(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 3) return;
    database.exec(`CREATE TABLE IF NOT EXISTS kavita_series (series_id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS download_jobs (chapter_id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
      PRAGMA user_version = 3;`);
  })();
}
/** Single administrator account; preserves all pre-account application data. */
export function migrateV4(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 4) return;
    database.exec(`CREATE TABLE IF NOT EXISTS administrator (
      id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL,
      password_hash TEXT NOT NULL, session_epoch TEXT NOT NULL);
      PRAGMA user_version = 4;`);
  })();
}
/** Sticky manual links and dismissals survive index refreshes and restarts. */
export function migrateV5(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 5) return;
    database.exec(`ALTER TABLE tracked_media ADD COLUMN kavita_manual INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE kavita_dismissals (series_id INTEGER PRIMARY KEY);
      CREATE UNIQUE INDEX tracked_identity ON tracked_media(json_extract(media_json, '$.id'));
      PRAGMA user_version = 5;`);
  })();
}
/** Source choices, catalog detachments and cover selections survive restarts. */
export function migrateV6(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 6) return;
    database.exec(`ALTER TABLE tracked_media ADD COLUMN off_catalog INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tracked_media ADD COLUMN cover_choice_json TEXT NOT NULL DEFAULT '"auto"';
      ALTER TABLE tracked_media ADD COLUMN source_match_at TEXT;
      CREATE TABLE source_links (
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL, manga_id INTEGER NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY(tracked_id,source_id,manga_id));
      CREATE TABLE source_dismissals (
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL, manga_id INTEGER NOT NULL,
        PRIMARY KEY(tracked_id,source_id,manga_id));
      PRAGMA user_version = 6;`);
  })();
}
/** Persist the per-entry banner choice, including for existing tracked entries. */
export function migrateV7(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 7) return;
    database.exec(`ALTER TABLE tracked_media ADD COLUMN backdrop TEXT NOT NULL DEFAULT 'auto'
      CHECK(backdrop IN ('auto','hidden'));
      PRAGMA user_version = 7;`);
  })();
}
export function sourceStatuses(
  id: number,
  selections: TrackedMedia['sources'],
  media: UnifiedMedia,
  loaded?: SourceLinkStatus[],
): SourceLinkStatus[] {
  const rows = loaded
    ? []
    : (statement('SELECT payload FROM source_links WHERE tracked_id=?').all(id) as {
        payload: string;
      }[]);
  const statuses = loaded ?? rows.map((r) => JSON.parse(r.payload) as SourceLinkStatus);
  return selections.map(
    (s) =>
      statuses.find(
        (v) => v.sourceId === s.sourceId && v.suwayomiMangaId === s.suwayomiMangaId,
      ) ?? {
        sourceId: s.sourceId,
        suwayomiMangaId: s.suwayomiMangaId,
        title: media.title,
        thumbnailUrl:
          media.sources.find(
            (v) => v.sourceId === s.sourceId && v.suwayomiMangaId === s.suwayomiMangaId,
          )?.thumbnailUrl ??
          `/api/suwayomi/image?path=${encodeURIComponent(`/api/v1/manga/${s.suwayomiMangaId}/thumbnail`)}`,
        latestChapter: null,
        chapterCount: null,
        checkedAt: null,
        auto: false,
        error: null,
      },
  );
}
export function saveSourceStatus(id: number, status: SourceLinkStatus) {
  statement(
    `INSERT INTO source_links(tracked_id,source_id,manga_id,payload) VALUES(?,?,?,?)
    ON CONFLICT(tracked_id,source_id,manga_id) DO UPDATE SET payload=excluded.payload`,
  ).run(id, status.sourceId, status.suwayomiMangaId, JSON.stringify(status));
}
export function manualKavitaLink(id: number) {
  return Boolean(
    (
      statement('SELECT kavita_manual FROM tracked_media WHERE id=?').get(id) as
        { kavita_manual: number } | undefined
    )?.kavita_manual,
  );
}
export function untrack(id: number) {
  const cover = storedCover(id);
  db().transaction(() => {
    const tracked = getTracked(id);
    const series = tracked
      ? (matchKavita(tracked.media, tracked.kavitaSeriesId) ??
        matchKavita({
          title: tracked.media.title,
          altTitles: tracked.media.altTitles,
          kavitaSeriesId: null,
        }))
      : null;
    const seriesId =
      tracked?.kavitaSeriesId ??
      series?.seriesId ??
      (tracked?.media.id.startsWith('kavita:') ? Number(tracked.media.id.slice(7)) : null);
    if (seriesId)
      statement('INSERT OR IGNORE INTO kavita_dismissals(series_id) VALUES(?)').run(seriesId);
    statement('DELETE FROM tracked_media WHERE id=?').run(id);
  })();
  if (cover) deleteStoredCoverFile(cover);
}
export function sameMedia(a: UnifiedMedia, b: UnifiedMedia) {
  return (
    a.type === b.type &&
    (a.id === b.id ||
      (a.anilistId !== null && a.anilistId === b.anilistId) ||
      (a.mangadexId !== null && a.mangadexId === b.mangadexId) ||
      (a.mangaUpdatesId !== null && a.mangaUpdatesId === b.mangaUpdatesId))
  );
}
/** Exact catalog identities win; a unique linked source/series is also authoritative. */
const trackingLookups = new WeakMap<
  TrackedMedia[],
  (media: UnifiedMedia) => TrackedMedia | undefined
>();
export function trackedForMedia(media: UnifiedMedia, entries: TrackedMedia[]) {
  let lookup = trackingLookups.get(entries);
  if (!lookup) {
    const exact = new Map<string, TrackedMedia>();
    const sources = new Map<string, TrackedMedia[]>();
    const series = new Map<string, TrackedMedia[]>();
    const add = (map: Map<string, TrackedMedia[]>, key: string, t: TrackedMedia) => {
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    };
    for (const t of entries) {
      exact.set(`${t.type}:id:${t.media.id}`, t);
      if (t.anilistId !== null) exact.set(`${t.type}:anilist:${t.anilistId}`, t);
      if (t.media.mangaUpdatesId !== null)
        exact.set(`${t.type}:mangaupdates:${t.media.mangaUpdatesId}`, t);
      if (t.mangadexId !== null) exact.set(`${t.type}:mangadex:${t.mangadexId}`, t);
      if (t.kavitaSeriesId !== null) add(series, `${t.type}:${t.kavitaSeriesId}`, t);
      for (const s of t.sources) add(sources, `${t.type}:${s.sourceId}:${s.suwayomiMangaId}`, t);
    }
    lookup = (m) => {
      const direct =
        exact.get(`${m.type}:id:${m.id}`) ??
        exact.get(`${m.type}:anilist:${m.anilistId}`) ??
        exact.get(`${m.type}:mangadex:${m.mangadexId}`) ??
        exact.get(`${m.type}:mangaupdates:${m.mangaUpdatesId}`);
      if (direct) return direct;
      const hits = new Set([
        ...(m.id.startsWith('kavita:') ? (series.get(`${m.type}:${m.id.slice(7)}`) ?? []) : []),
        ...m.sources.flatMap(
          (s) => sources.get(`${m.type}:${s.sourceId}:${s.suwayomiMangaId}`) ?? [],
        ),
      ]);
      return hits.size === 1 ? [...hits][0] : undefined;
    };
    trackingLookups.set(entries, lookup);
  }
  return lookup(media);
}
export function recordImport(
  media: UnifiedMedia,
  chapter: {
    id: number;
    chapterNumber: number;
    name: string;
    volume?: number | null;
    manga?: { id: number; source?: { id: string; name: string } };
  },
  namespace = sourceServerKey(),
) {
  const tracked = listTracked().find((t) => sameMedia(t.media, media));
  assertImportIdentity(media, chapter.id, namespace);
  const source =
    chapter.manga?.source ?? tracked?.sources.find((s) => s.suwayomiMangaId === chapter.manga?.id);
  const match = media.sources.find((s) => s.suwayomiMangaId === chapter.manga?.id);
  statement(
    `INSERT INTO imported_chapters(chapter_id, tracked_id, media_json, number, source_id, source_name, imported_at,volume,namespace)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(namespace,chapter_id) DO UPDATE SET tracked_id=excluded.tracked_id,media_json=excluded.media_json,
    number=excluded.number,source_id=excluded.source_id,source_name=excluded.source_name,volume=excluded.volume`,
  ).run(
    chapter.id,
    tracked?.id ?? null,
    JSON.stringify(media),
    chapter.chapterNumber >= 0 ? chapter.chapterNumber : null,
    source && 'id' in source ? source.id : (source?.sourceId ?? match?.sourceId ?? null),
    source && 'name' in source ? source.name : (source?.sourceName ?? match?.sourceName ?? null),
    new Date().toISOString(),
    chapterVolume(chapter.name, chapter.volume),
    namespace,
  );
}
/** A reset at the same URL must fail closed rather than reassign another work's history. */
export function assertImportIdentity(
  media: UnifiedMedia,
  id: number,
  namespace = sourceServerKey(),
) {
  const existing = statement(
    'SELECT media_json,tracked_id FROM imported_chapters WHERE namespace=? AND chapter_id=?',
  ).get(namespace, id) as { media_json: string; tracked_id: number | null } | undefined;
  if (!existing || sameMedia(JSON.parse(existing.media_json), media)) return;
  const tracked = trackedForMedia(media, listTracked());
  if (tracked && tracked.id === existing.tracked_id) return;
  throw new AppError(
    'SOURCE_CHANGED',
    'Chapter identity is already assigned to a different work',
    409,
  );
}
export function observeChapters(
  trackedId: number,
  chapters: SourceChapter[],
  namespace = sourceServerKey(),
) {
  const insert =
    statement(`INSERT INTO observed_chapters(tracked_id,chapter_id,number,source_id,source_name,volume,namespace)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(namespace,tracked_id,chapter_id) DO UPDATE SET number=excluded.number,volume=excluded.volume
    WHERE number IS NOT excluded.number OR volume IS NOT excluded.volume`);
  // Unchanged chapters are not rewritten: every write fired the version triggers, so a check of
  // a long series invalidated every view thousands of times.
  db().transaction(() => {
    for (const c of chapters) {
      insert.run(
        trackedId,
        c.id,
        c.number,
        c.sourceId,
        c.sourceName,
        chapterVolume(c.name, c.volume),
        namespace,
      );
      statement(
        `INSERT INTO observation_dates(tracked_id,chapter_id,at,uploaded_at,namespace) VALUES(?,?,?,?,?)
        ON CONFLICT(namespace,tracked_id,chapter_id) DO UPDATE SET uploaded_at=excluded.uploaded_at
        WHERE uploaded_at IS NOT excluded.uploaded_at`,
      ).run(trackedId, c.id, new Date().toISOString(), sourceUploadDate(c.uploadDate), namespace);
    }
    const numbers = chapters.flatMap((c) => (c.number === null ? [] : [c.number]));
    if (numbers.length)
      statement('UPDATE tracked_media SET released=? WHERE id=? AND COALESCE(released,0)<?').run(
        Math.max(...numbers),
        trackedId,
        Math.max(...numbers),
      );
  })();
}
export function indexCatalog(rows: (SourceMatch & { title: string; altTitles?: string[] })[]) {
  const database = db();
  const keyInsert = database.prepare(
    'INSERT INTO catalog_keys(source_id,source_manga_id) VALUES(?,?) ON CONFLICT DO NOTHING',
  );
  const keyGet = database.prepare(
    'SELECT id FROM catalog_keys WHERE source_id=? AND source_manga_id=?',
  );
  const remove = database.prepare('DELETE FROM catalog_fts WHERE rowid=?');
  const insert = database.prepare(
    'INSERT INTO catalog_fts(rowid,title,alt_titles,source_id,source_name,source_manga_id,thumbnail_url,lang,manga_url) VALUES(?,?,?,?,?,?,?,?,?)',
  );
  database.transaction(() => {
    for (const row of rows) {
      keyInsert.run(row.sourceId, String(row.suwayomiMangaId));
      const { id } = keyGet.get(row.sourceId, String(row.suwayomiMangaId)) as { id: number };
      remove.run(id);
      insert.run(
        id,
        row.title,
        (row.altTitles ?? []).join(' '),
        row.sourceId,
        row.sourceName,
        String(row.suwayomiMangaId),
        row.thumbnailUrl,
        row.lang,
        row.mangaUrl,
      );
    }
  })();
}
export function searchCatalog(query: string): (SourceMatch & { title: string })[] {
  const tokens = query
    .normalize('NFKD')
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 16);
  if (!tokens?.length) return [];
  const match = tokens.map((t) => `"${t}"*`).join(' AND ');
  const rows = statement(
    'SELECT * FROM catalog_fts WHERE catalog_fts MATCH ? ORDER BY rank LIMIT 100',
  ).all(match) as Record<string, string>[];
  return rows.map((r) => ({
    title: r.title,
    sourceId: r.source_id,
    sourceName: r.source_name,
    suwayomiMangaId: Number(r.source_manga_id),
    thumbnailUrl: r.thumbnail_url || null,
    lang: r.lang,
    mangaUrl: r.manga_url,
  }));
}
type TrackedSnapshot = {
  version: number;
  entries: TrackedMedia[];
  byId: Map<number, TrackedMedia>;
  retry: Map<number, number>;
};
const trackedSnapshots = new Map<number, TrackedSnapshot>();
/**
 * Single works read since the last write: a background pass reads the same work several times
 * (getTracked before and after each step), and every write would otherwise rebuild it each time.
 */
const singleSnapshots = new Map<number, { version: number; byId: Map<number, TrackedSnapshot> }>();
/** Whole-library rebuilds, watched by the scale tests: background work must not cause one per work. */
export const trackedStats = { rebuilds: 0 };
function snapshotTracked(id?: number) {
  const userId = tenantId();
  const version = writeVersion();
  const trackedSnapshot = trackedSnapshots.get(userId);
  // The version read inside a transaction includes its own writes: a match is safe there too.
  if (trackedSnapshot?.version === version) return trackedSnapshot;
  const singles = singleSnapshots.get(userId);
  if (id !== undefined && singles?.version === version) {
    const hit = singles.byId.get(id);
    if (hit) return hit;
  }
  if (id === undefined) trackedStats.rebuilds++;
  const outerTransaction = db().inTransaction;
  const resolveAdult = adultResolver();
  const settings = getSettings();
  const namespace = sourceConnectionKey(settings);
  const linkedProgress = Boolean(settings.kavitaApiKey);
  const kavitaUrl = settings.kavitaUrl.replace(/\/+$/, '');
  const classify = kavitaLibraryClassification(settings.libraryTargets);
  // A read transaction gives one consistent snapshot when another process commits concurrently.
  const result = db().transaction(() => {
    const select = (sql: string, column: string, suffix = '') =>
      statement(sql + (id === undefined ? '' : ` WHERE ${column}=?`) + suffix).all(
        ...(id === undefined ? [] : [id]),
      );
    const rows = select(
      `SELECT *, (SELECT json_object('chapterId',chapter_id,'number',number,'page',page,'pageCount',page_count,'volume',(SELECT number FROM local_reader_chapters WHERE id=-reader_progress.chapter_id AND media_id LIKE '@volume:%'),'unit',COALESCE((SELECT CASE WHEN media_id LIKE '@volume:%' THEN 'volume' ELSE 'chapter' END FROM local_reader_chapters WHERE id=-reader_progress.chapter_id),'chapter'),'updatedAt',updated_at) FROM reader_progress WHERE media_id=json_extract(tracked_media.media_json,'$.id') ORDER BY updated_at DESC,rowid DESC LIMIT 1) AS reader_position_json FROM tracked_media`,
      'id',
      ' ORDER BY id DESC',
    ) as Record<string, unknown>[];
    // Every integration's links of the works, in one query.
    const integrationLinksOf = integrationLinks(id);
    const links = new Map<number, SourceLinkStatus[]>();
    for (const r of select('SELECT tracked_id,payload FROM source_links', 'tracked_id') as {
      tracked_id: number;
      payload: string;
    }[]) {
      const values = links.get(r.tracked_id) ?? [];
      values.push(JSON.parse(r.payload));
      links.set(r.tracked_id, values);
    }
    const covers = new Map(
      (
        select('SELECT * FROM stored_covers', 'tracked_id') as {
          tracked_id: number;
          context: string;
          hash: string;
        }[]
      ).map((r) => [r.tracked_id, r]),
    );
    const coverStatuses = new Map(
      (
        select('SELECT * FROM kavita_cover_status', 'tracked_id') as {
          tracked_id: number;
          context: string;
          hash: string;
          series_id: number;
          state: 'pending' | 'synced' | 'failed';
          error: string | null;
        }[]
      ).map((r) => [r.tracked_id, r]),
    );
    const resolved = new Map(
      (
        select('SELECT * FROM resolved_covers', 'tracked_id') as {
          tracked_id: number;
          context: string;
          url: string;
        }[]
      ).map((r) => [r.tracked_id, r]),
    );
    // SQLite groups distinct ownership/observations once for the entire library.
    const ledgerNumbers = (table: string) => {
      const scoped = table === 'observed_chapters';
      const rows = statement(`SELECT tracked_id,
        json_group_array(DISTINCT number) FILTER(WHERE number IS NOT NULL) AS numbers,
        json_group_array(DISTINCT volume) FILTER(WHERE volume IS NOT NULL) AS volumes
        FROM ${table} WHERE (number IS NOT NULL OR volume IS NOT NULL) ${scoped ? 'AND namespace=?' : ''} ${id === undefined ? '' : 'AND tracked_id=?'} GROUP BY tracked_id`).all(
        ...(scoped ? [namespace] : []),
        ...(id === undefined ? [] : [id]),
      ) as { tracked_id: number; numbers: string; volumes: string }[];
      return {
        numbers: new Map(rows.map((r) => [r.tracked_id, JSON.parse(r.numbers) as number[]])),
        volumes: new Map(rows.map((r) => [r.tracked_id, JSON.parse(r.volumes) as number[]])),
      };
    };
    const imports = ledgerNumbers('imported_chapters'),
      observations = ledgerNumbers('observed_chapters');
    const imported = imports.numbers,
      observed = observations.numbers,
      observedVolumes = observations.volumes;
    const overrideImports = new Map<number, StockImport[]>();
    if (rows.some((r) => r.volume_override_json)) {
      for (const row of statement(`SELECT tracked_id,namespace,chapter_id,number,volume FROM imported_chapters
        WHERE number IS NOT NULL AND tracked_id IN (SELECT id FROM tracked_media WHERE volume_override_json IS NOT NULL)`).all() as (StockImport & {
        tracked_id: number;
      })[]) {
        const list = overrideImports.get(row.tracked_id) ?? [];
        list.push(row);
        overrideImports.set(row.tracked_id, list);
      }
    }
    const external = new Map<string, import('@/types/shared').ChapterRelease[]>();
    const releaseKeys = (m: UnifiedMedia) =>
      [
        m.id,
        ...(m.anilistId ? [`anilist:${m.anilistId}`] : []),
        ...(m.mangadexId ? [`mangadex:${m.mangadexId}`] : []),
      ].map((id) => `${m.type}:${id}`);
    // One work: only its own releases (filtered by SQLite, not decoded one by one).
    const one =
      id !== undefined && rows[0] ? (JSON.parse(String(rows[0].media_json)) as UnifiedMedia) : null;
    // Only the identities the work has, so each term uses its expression index.
    const identity = one
      ? [
          "json_extract(payload,'$.media.id')=@id",
          ...(one.anilistId ? ["json_extract(payload,'$.media.anilistId')=@anilist"] : []),
          ...(one.mangadexId ? ["json_extract(payload,'$.media.mangadexId')=@mangadex"] : []),
        ]
      : [];
    for (const row of (one
      ? statement(
          `SELECT payload FROM chapter_releases WHERE (${identity.join(' OR ')})
            AND released_at<=@now
            AND (json_extract(payload,'$.unit')='volume' OR json_extract(payload,'$.provider')='royalroad')`,
        ).all({
          now: new Date().toISOString(),
          id: one.id,
          ...(one.anilistId ? { anilist: one.anilistId } : {}),
          ...(one.mangadexId ? { mangadex: one.mangadexId } : {}),
        })
      : statement(
          "SELECT payload FROM chapter_releases WHERE released_at<=? AND (json_extract(payload,'$.unit')='volume' OR json_extract(payload,'$.provider')='royalroad')",
        ).all(new Date().toISOString())) as { payload: string }[]) {
      const r = JSON.parse(row.payload) as import('@/types/shared').ChapterRelease;
      if (r.unit !== 'volume' && r.provider !== 'royalroad') continue;
      for (const key of releaseKeys(r.media)) {
        const list = external.get(key) ?? [];
        list.push(r);
        external.set(key, list);
      }
    }
    const retry = new Map<number, number>();
    const match = kavitaMatcher(id);
    const entries = rows.map((r): TrackedMedia => {
      const id = Number(r.id);
      const rawMedia = JSON.parse(String(r.media_json)) as UnifiedMedia;
      for (const key of SHEET_ONLY_KEYS)
        delete (rawMedia as unknown as Record<string, unknown>)[key];
      rawMedia.title ??= String(r.title);
      rawMedia.altTitles ??= [];
      const sources = JSON.parse(String(r.sources_json)) as TrackedMedia['sources'];
      const sourceStatus = sourceStatuses(id, sources, rawMedia, links.get(id) ?? []);
      const coverChoice = JSON.parse(String(r.cover_choice_json)) as CoverChoice;
      const kavitaMap = parseKavitaMap(r.kavita_map);
      const kavita = applyKavitaMap(
        match(rawMedia, r.kavita_series_id as number | null),
        kavitaMap,
      );
      const identity = r.off_catalog || isServerWorkId(rawMedia.id) ? 'off-catalog' : 'catalog';
      const automaticCovers = [
        ...new Set(
          [
            identity === 'catalog' ? rawMedia.coverUrl : null,
            ...sourceStatus.map((s) => s.thumbnailUrl),
            kavita ? `/api/kavita/image?seriesId=${kavita.seriesId}` : rawMedia.coverUrl,
          ].filter((v): v is string => Boolean(v)),
        ),
      ];
      const context = coverContext(rawMedia.id, identity, coverChoice);
      const stored = covers.get(id);
      const saved = resolved.get(id);
      const stable = stored?.context === context;
      const coverUrl = stable
        ? `/api/covers/${id}?v=${stored.hash}`
        : coverChoice === 'auto'
          ? saved?.context === context
            ? saved.url || null
            : (automaticCovers[0] ?? null)
          : saved?.context === context && !saved.url
            ? null
            : (r.cover_url as string | null);
      const media = {
        ...rawMedia,
        ...classify(rawMedia, kavita),
        title: (r.display_title as string | null) ?? String(r.title),
        altTitles: r.display_title
          ? [...new Set([rawMedia.title, ...rawMedia.altTitles])]
          : rawMedia.altTitles,
        trackedId: id,
        ...resolveAdult({
          ...rawMedia,
          trackedId: id,
          kavitaSeriesId: kavita?.seriesId ?? (r.kavita_series_id as number | null),
          adult: Boolean(rawMedia.adult || kavita?.adult),
        }),
        kavita: kavitaPresence(kavita, kavitaUrl),
        kavitaSeriesId: kavita?.seriesId ?? (r.kavita_series_id as number | null),
        coverUrl,
      };
      const unit = r.unit as 'chapter' | 'volume';
      const volumeMode = unit === 'volume';
      const stock = r.volume_override_json
        ? projectStock(
            kavita,
            overrideImports.get(id) ?? [],
            r.volume_override_json,
            stockContext(kavitaUrl),
          )
        : null;
      const owned = new Set(
        volumeMode
          ? (stock?.volumes ?? [...(kavita?.volumes ?? [])])
          : (stock?.chapters.map((c) => c.number) ?? [
              ...(imported.get(id) ?? []),
              ...(kavita?.numbers ?? []),
            ]),
      );
      const seen = [
        ...new Set([
          ...((volumeMode ? observedVolumes : observed).get(id) ?? []),
          ...releaseKeys(media)
            .flatMap((key) => external.get(key) ?? [])
            .filter(
              (r) =>
                sameMedia(r.media, media) &&
                (volumeMode ? r.unit === 'volume' : r.provider === 'royalroad'),
            )
            .flatMap((r) => (volumeMode ? r.volume : r.chapter) ?? []),
        ]),
      ];
      const known = [
        volumeMode ? media.volumes : media.chapters,
        volumeMode ? null : (r.released as number | null),
        ...seen,
        ...owned,
        ...(volumeMode ? [] : sourceStatus.map((s) => s.latestChapter)),
      ].filter((n): n is number => n !== null);
      const chapterRead = r.last_read as number | null;
      const derivedRead =
        volumeMode && chapterRead !== null
          ? Math.max(
              0,
              ...[...owned].filter((v) => {
                if (stock?.declared.includes(v)) return false;
                const chapters = kavita?.chapterFiles?.filter((c) => c.volume === v) ?? [];
                return chapters.length > 0 && chapters.every((c) => c.number <= chapterRead);
              }),
            )
          : null;
      const read = volumeMode
        ? ((r.volume_read as number | null) ??
          (stock?.asVolumes ? derivedRead : (kavita?.volumeRead ?? derivedRead)))
        : chapterRead;
      retry.set(
        id,
        r.source_match_at ? Date.parse(String(r.source_match_at)) + SOURCE_MATCH_RETRY_MS : 0,
      );
      return {
        id,
        unit,
        ownedAsVolumes: stock?.asVolumes ?? false,
        ownedChapterCount:
          stock?.chapters.length ??
          new Set([...(imported.get(id) ?? []), ...(kavita?.numbers ?? [])]).size,
        ownedVolumes: stock?.volumes ?? kavita?.volumes ?? [],
        // A Kavita series holds this work (a book or novel can be one file with no chapters).
        inKavita: Boolean(kavita),
        chapterRead,
        volumeRead: volumeMode
          ? read
          : ((r.volume_read as number | null) ??
            (stock?.asVolumes ? null : (kavita?.volumeRead ?? null))),
        anilistId: r.anilist_id as number | null,
        mangadexId: r.mangadex_id as string | null,
        title: media.title,
        customTitle: r.display_title !== null,
        titleOptions: [
          rawMedia.title,
          ...rawMedia.altTitles,
          ...(kavita?.names ?? []),
          kavita?.name ?? '',
        ]
          .map((name) => name.trim())
          .filter(
            (name, i, names) =>
              name && names.findIndex((n) => n.toLowerCase() === name.toLowerCase()) === i,
          ),
        type: media.type,
        coverUrl,
        coverChoice,
        kavitaCoverSync: Boolean(r.kavita_cover_sync),
        jellyfinLink:
          (integrationLinksOf.get(id)?.jellyfin as TrackedMedia['jellyfinLink']) ?? null,
        ...(kavitaMap ? { kavitaMap } : {}),
        ...(typeof integrationLinksOf.get(id)?.stash === 'string'
          ? { stashLink: integrationLinksOf.get(id)!.stash as string }
          : {}),
        kavitaCover:
          !settings.kavitaCovers || !r.kavita_cover_sync || !kavita || !coverUrl
            ? { state: 'none', error: null }
            : (() => {
                const status = coverStatuses.get(id);
                return status?.context === context &&
                  status.series_id === kavita.seriesId &&
                  status.hash === (stable ? stored.hash : '')
                  ? { state: status.state, error: status.error }
                  : { state: 'pending', error: null };
              })(),
        backdrop: r.backdrop as TrackedMedia['backdrop'],
        coverFallbacks:
          !stable && coverChoice === 'auto' ? automaticCovers.filter((v) => v !== coverUrl) : [],
        sourceMatch: sources.length ? 'linked' : 'queued',
        sourceStatus,
        identity,
        ...(r.off_catalog ? { keptOffCatalog: true } : {}),
        kavitaSeriesId: r.kavita_series_id as number | null,
        autoDownload: Boolean(r.auto_download),
        favorite: Boolean(r.favorite),
        rating: typeof r.rating === 'number' ? r.rating : null,
        completedThrough: typeof r.completed_through === 'number' ? r.completed_through : null,
        createdAt: String(r.created_at),
        media,
        sources,
        status: r.status as TrackedMedia['status'],
        readerPosition: r.reader_position_json ? JSON.parse(String(r.reader_position_json)) : null,
        lastReadAt: r.last_read_at as string | null,
        progress: {
          read,
          owned: owned.size,
          released: known.length ? Math.max(...known) : null,
          unread: [...owned].filter((n) => read === null || n > read).length,
          readSource:
            settings.progressSource === 'suwayomi'
              ? r.progress_checked && sources.length
                ? 'suwayomi'
                : 'none'
              : linkedProgress && (r.progress_checked || (volumeMode && read !== null))
                ? 'kavita'
                : 'none',
        },
        newChapters: seen.filter((n) => !owned.has(n)).length,
      };
    });
    const snapshot = { version, entries, byId: new Map(entries.map((t) => [t.id, t])), retry };
    if (id === undefined && !outerTransaction) trackedSnapshots.set(userId, snapshot);
    if (id !== undefined && !outerTransaction) {
      let memo = singleSnapshots.get(userId);
      if (memo?.version !== version)
        singleSnapshots.set(userId, (memo = { version, byId: new Map() }));
      // Bounded: a pass over the whole library between two writes keeps the latest works only.
      if (memo.byId.size >= 500) memo.byId.clear();
      memo.byId.set(id, snapshot);
    }
    return snapshot;
  })();
  // Prime committed index/settings caches after our read transaction. Never publish a
  // cache assembled inside a caller's write transaction (its version may roll back).
  if (!outerTransaction) {
    kavitaMatcher();
  }
  return result;
}
function matchingState(
  t: TrackedMedia,
  matching: ReturnType<typeof activeSourceMatch>,
  retry: Map<number, number>,
): TrackedMedia {
  return {
    ...t,
    sourceMatch: t.sources.length
      ? 'linked'
      : matching?.id === t.id
        ? 'searching'
        : (retry.get(t.id) ?? 0) <= Date.now()
          ? 'queued'
          : 'not-found',
  };
}
export function listTracked(): TrackedMedia[] {
  const snapshot = snapshotTracked();
  const matching = activeSourceMatch();
  return snapshot.entries.map((t) => matchingState(t, matching, snapshot.retry));
}
export function getTracked(id: number): TrackedMedia | undefined {
  const snapshot = snapshotTracked(id);
  const t = snapshot.byId.get(id);
  return t ? matchingState(t, activeSourceMatch(), snapshot.retry) : undefined;
}
/**
 * The followed works using one of these source series (linked, or offered with `offered`), without
 * reading the rest of the library.
 */
export function trackedBySources(
  selections: { sourceId: string; suwayomiMangaId: number }[],
  offered = false,
): TrackedMedia[] {
  const ids = JSON.stringify(selections.map((s) => s.suwayomiMangaId));
  const using = (column: string) => `EXISTS(SELECT 1 FROM json_each(${column}) AS s
    WHERE json_extract(s.value,'$.suwayomiMangaId') IN (SELECT value FROM json_each(@ids)))`;
  const rows = statement(`SELECT id FROM tracked_media WHERE ${using('sources_json')}
    ${offered ? `OR ${using("json_extract(media_json,'$.sources')")}` : ''} ORDER BY id DESC`).all({
    ids,
  }) as { id: number }[];
  return rows.flatMap(({ id }) => {
    const t = getTracked(id);
    return t &&
      [...t.sources, ...(offered ? (t.media.sources ?? []) : [])].some((s) =>
        selections.some(
          (v) => v.sourceId === s.sourceId && v.suwayomiMangaId === s.suwayomiMangaId,
        ),
      )
      ? [t]
      : [];
  });
}
/** Client artwork cannot replace the authoritative artwork of an already followed work. */
export function authoritativeMedia(media: UnifiedMedia, identityEdit = false): UnifiedMedia {
  media = automaticMedia(media);
  const tracked = trackedForMedia(media, listTracked());
  return tracked &&
    sameMedia(tracked.media, media) &&
    (!identityEdit || tracked.identity === 'catalog')
    ? {
        ...media,
        title: tracked.title,
        kavitaSeriesId: tracked.kavitaSeriesId,
        adult: Boolean(
          media.adult ||
          JSON.parse(
            (
              statement('SELECT media_json FROM tracked_media WHERE id=?').get(tracked.id) as {
                media_json: string;
              }
            ).media_json,
          ).adult,
        ),
        coverUrl: tracked.media.coverUrl,
        bannerUrl: tracked.media.bannerUrl,
      }
    : media;
}

export function track(input: TrackRequest): TrackedMedia {
  return db()
    .transaction(() => insertTracked(input))
    .immediate();
}
/** All works in this database belong to the current tenant. */
export function requireFollowed(id: number) {
  if (!statement('SELECT 1 FROM tracked_media WHERE id=?').get(id))
    throw new AppError('NOT_FOUND', 'Work not found', 404);
}
function insertTracked(input: TrackRequest): TrackedMedia {
  // Indexed lookups (anilist_id, mangadex_id, media id): adding a work costs the same in a
  // library of 10 or 50,000.
  const found = statement(
    `SELECT id FROM tracked_media WHERE (@anilist IS NOT NULL AND anilist_id=@anilist)
      OR (@mangadex IS NOT NULL AND mangadex_id=@mangadex) OR json_extract(media_json,'$.id')=@id
      LIMIT 1`,
  ).get({
    anilist: input.media.anilistId,
    mangadex: input.media.mangadexId,
    id: input.media.id,
  }) as { id: number } | undefined;
  const existing = found ? getTracked(found.id) : undefined;
  if (existing) return existing;
  const m = { ...automaticMedia(input.media), trackedId: null };
  const id = Number(
    statement(
      'INSERT INTO tracked_media(anilist_id,mangadex_id,title,type,cover_url,kavita_series_id,auto_download,created_at,media_json,sources_json,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    ).run(
      m.anilistId,
      m.mangadexId,
      m.title,
      m.type,
      m.coverUrl,
      input.kavitaSeriesId ?? null,
      Number(input.autoDownload ?? false),
      new Date().toISOString(),
      JSON.stringify(m),
      JSON.stringify(input.sources ?? []),
      input.status ?? 'READING',
    ).lastInsertRowid,
  );
  if (input.kavitaSeriesId !== undefined)
    statement('UPDATE tracked_media SET kavita_manual=1 WHERE id=?').run(id);
  // Imports can precede tracking; link their durable identity when the series is added.
  const unlinked = statement(
    'SELECT chapter_id,namespace,media_json FROM imported_chapters WHERE tracked_id IS NULL',
  ).all() as { chapter_id: number; namespace: string; media_json: string }[];
  for (const row of unlinked)
    if (sameMedia(JSON.parse(row.media_json), m))
      statement('UPDATE imported_chapters SET tracked_id=? WHERE chapter_id=? AND namespace=?').run(
        id,
        row.chapter_id,
        row.namespace,
      );
  const created = getTracked(id)!;
  for (const status of created.sourceStatus) saveSourceStatus(id, status);
  wakeWorker();
  return getTracked(id)!;
}
/** One batch's control fields, without parsing or cloning the whole history. */
export function batchControl(id: string): { state: string; error: string | null } | null {
  const row = statement(
    "SELECT json_extract(payload,'$.state') AS state, json_extract(payload,'$.error') AS error FROM download_batches WHERE id=?",
  ).get(id) as { state: string; error: string | null } | undefined;
  return row ?? null;
}
export function saveBatch(batch: DownloadBatch, linkUpdates = true) {
  batch.sourceKey ??= sourceServerKey();
  statement(
    'INSERT INTO download_batches(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
  ).run(batch.id, JSON.stringify(batch));
  if (!linkUpdates) return;
  for (const t of listTracked().filter((t) => sameMedia(t.media, batch.media))) {
    const link = statement(`UPDATE update_chapters SET batch_id=? WHERE chapter_id=? AND entry_id IN
      (SELECT id FROM update_entries WHERE tracked_id=? AND namespace=?)`);
    const alternate = statement(`UPDATE update_chapters SET batch_id=? WHERE number=(
      SELECT number FROM observed_chapters WHERE tracked_id=? AND chapter_id=? AND namespace=?) AND entry_id IN
      (SELECT id FROM update_entries WHERE tracked_id=? AND namespace=?)`);
    for (const id of batch.chapterIds) {
      link.run(batch.id, id, t.id, batch.sourceKey);
      alternate.run(batch.id, t.id, id, batch.sourceKey, t.id, batch.sourceKey);
    }
  }
}
const batchState = tenantState(() => ({
  snapshot: undefined as { version: number; entries: DownloadBatch[] } | undefined,
}));
export function listBatches(): DownloadBatch[] {
  const state = batchState();
  const batchSnapshot = state.snapshot;
  const version = writeVersion('batches');
  if (batchSnapshot?.version === version) return structuredClone(batchSnapshot.entries);
  const entries = (
    statement('SELECT payload FROM download_batches ORDER BY rowid DESC').all() as {
      payload: string;
    }[]
  ).map((r) => {
    const batch = JSON.parse(r.payload) as DownloadBatch;
    batch.chapterIds = batch.chapterIds.slice(0, 500);
    batch.chapters = batch.chapterIds.map(
      (id) =>
        batch.chapters?.find((c) => c.id === id) ?? {
          id,
          name: '',
          number: null,
          sourceName: '',
          state: batch.importedIds.includes(id)
            ? 'done'
            : batch.state === 'error'
              ? 'error'
              : 'queued',
          progress: null,
          error: batch.state === 'error' && !batch.importedIds.includes(id) ? batch.error : null,
        },
    );
    batch.scan ??= null;
    return batch;
  });
  if (!db().inTransaction) state.snapshot = { version, entries };
  return structuredClone(entries);
}
export function acquireWorker(owner: string): boolean {
  const now = Date.now();
  return (
    statement(
      'INSERT INTO worker_lock(id,owner,expires_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE worker_lock.expires_at < ? OR worker_lock.owner = ?',
    ).run(owner, now + 90_000, now, owner).changes === 1
  );
}

/** Old source dates were observation timestamps, with no recoverable upload provenance. */
export function migrateV8(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 8) return;
    database.exec(`ALTER TABLE observation_dates ADD COLUMN uploaded_at TEXT;
      CREATE INDEX observation_upload ON observation_dates(uploaded_at,tracked_id,chapter_id);
      CREATE TABLE source_baselines (
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL, manga_id INTEGER NOT NULL,
        PRIMARY KEY(tracked_id,source_id,manga_id));
      DELETE FROM chapter_releases WHERE json_extract(payload,'$.provider')='source';
      DELETE FROM update_chapters;
      DELETE FROM update_entries;
      DELETE FROM metadata_cache WHERE key LIKE 'detail:%suwayomi:%';
      UPDATE tracked_media SET media_json=json_set(media_json,'$.adult',json('false'))
        WHERE json_extract(media_json,'$.id') LIKE 'suwayomi:%';
      PRAGMA user_version=8;`);
  })();
}

/** Split existing reading state from the shared works in one atomic, repeatable migration. */
export function migrateV9(database: Database.Database) {
  database
    .transaction(() => {
      if (Number(database.pragma('user_version', { simple: true })) >= 9) return;
      database.exec(`CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('admin','member')), password_hash TEXT NOT NULL,
      session_epoch TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT,
      adult_content INTEGER NOT NULL DEFAULT 0 CHECK(adult_content IN (0,1)), kavita_key TEXT);
      CREATE TABLE user_library (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'READING',last_read REAL,last_read_at TEXT,
        progress_checked INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,
        PRIMARY KEY(user_id,tracked_id));
      CREATE INDEX user_library_tracked ON user_library(tracked_id,user_id);
      CREATE TABLE user_dismissals (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id,tracked_id));
      INSERT INTO users(id,username,role,password_hash,session_epoch,created_at,adult_content)
        SELECT 1,username,'admin',password_hash,session_epoch,strftime('%Y-%m-%dT%H:%M:%fZ','now'),
          COALESCE((SELECT CAST(value AS TEXT)='true' FROM settings WHERE key='adultContent'),0)
        FROM administrator WHERE id=1;
      INSERT INTO user_library(user_id,tracked_id,status,last_read,last_read_at,progress_checked,created_at)
        SELECT 1,id,status,last_read,last_read_at,progress_checked,created_at FROM tracked_media
        WHERE EXISTS(SELECT 1 FROM users WHERE id=1);
      INSERT OR IGNORE INTO write_versions VALUES('users',0);
      INSERT OR IGNORE INTO write_versions SELECT 'user:'||id,0 FROM users;
      PRAGMA user_version=9;`);
      // Retire credentials from the legacy table after the copy commits atomically.
      database.exec('DELETE FROM administrator');
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        const ref = op === 'DELETE' ? 'OLD' : 'NEW';
        database.exec(`CREATE TRIGGER version_user_library_${op} AFTER ${op} ON user_library BEGIN
        INSERT INTO write_versions(domain,version) VALUES('user:'||${ref}.user_id,1)
        ON CONFLICT(domain) DO UPDATE SET version=version+1; END;`);
      }
      database.exec(`CREATE TRIGGER version_users_INSERT AFTER INSERT ON users BEGIN
      INSERT OR IGNORE INTO write_versions VALUES('user:'||NEW.id,0);
      UPDATE write_versions SET version=version+1 WHERE domain='users'; END;
      CREATE TRIGGER version_users_UPDATE AFTER UPDATE OF role,password_hash,session_epoch,adult_content,kavita_key ON users BEGIN
      UPDATE write_versions SET version=version+1 WHERE domain='users' OR domain='user:'||NEW.id; END;
      CREATE TRIGGER version_users_DELETE AFTER DELETE ON users BEGIN
      UPDATE write_versions SET version=version+1 WHERE domain='users' OR domain='user:'||OLD.id; END;`);
    })
    .immediate();
}

/** Retire v9 memberships after preserving user 1's current reading state. Accounts are already copied. */
export function migrateV10(database: Database.Database) {
  database
    .transaction(() => {
      if (Number(database.pragma('user_version', { simple: true })) >= 10) return;
      if (tenantId() === 1) {
        database.exec(`UPDATE tracked_media SET
        status=u.status,last_read=u.last_read,last_read_at=u.last_read_at,
        progress_checked=u.progress_checked,created_at=u.created_at
        FROM user_library u WHERE u.tracked_id=tracked_media.id AND u.user_id=1;
        INSERT INTO settings(key,value) SELECT 'adultContent',CASE WHEN adult_content=1 THEN 'true' ELSE 'false' END FROM users WHERE id=1
        ON CONFLICT(key) DO UPDATE SET value=excluded.value;`);
      }
      database.exec(`DROP TABLE user_dismissals; DROP TABLE user_library; DROP TABLE users; DROP TABLE administrator;
      DELETE FROM write_versions WHERE domain='users' OR domain LIKE 'user:%';
      PRAGMA user_version=10;`);
    })
    .immediate();
}

/** Preserve catalog names separately from the user's presentation choice. */
export function migrateV11(database: Database.Database) {
  database
    .transaction(() => {
      if (Number(database.pragma('user_version', { simple: true })) >= 11) return;
      const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
      if (!columns.some((column) => column.name === 'display_title'))
        database.exec('ALTER TABLE tracked_media ADD COLUMN display_title TEXT');
      const row = database
        .prepare("SELECT value FROM settings WHERE key='libraryTargets'")
        .get() as { value: string } | undefined;
      if (row) {
        const targets = JSON.parse(row.value);
        if (Object.hasOwn(targets, 'NOVEL')) {
          for (const kind of ['LIGHT_NOVEL', 'WEB_NOVEL'])
            if (!Object.hasOwn(targets, kind)) targets[kind] = targets.NOVEL;
          database
            .prepare("UPDATE settings SET value=? WHERE key='libraryTargets'")
            .run(JSON.stringify(targets));
        }
      }
      if (
        database
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='worker_state'")
          .get()
      )
        database
          .prepare(
            "DELETE FROM worker_state WHERE key IN ('kavita_full_sync','kavita_index_context')",
          )
          .run();
      database.pragma('user_version=11');
    })
    .immediate();
}

/** Tenant-local, idempotent additive migration; chapter progress remains intact on unit changes. */
export function migrateV12(database: Database.Database) {
  database.transaction(() => {
    for (const [table, columns] of Object.entries({
      tracked_media: {
        unit: "TEXT NOT NULL DEFAULT 'chapter' CHECK(unit IN ('chapter','volume'))",
        volume_read: 'REAL',
      },
      imported_chapters: { volume: 'REAL' },
      observed_chapters: { volume: 'REAL' },
    })) {
      const existing = database.pragma(`table_info(${table})`) as { name: string }[];
      for (const [name, type] of Object.entries(columns))
        if (!existing.some((c) => c.name === name))
          database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
    if (Number(database.pragma('user_version', { simple: true })) < 12) {
      database
        .prepare(
          "DELETE FROM worker_state WHERE key IN ('kavita_full_sync','kavita_index_context')",
        )
        .run();
      const descriptors = database
        .prepare(
          `SELECT c.chapter_id,a.payload FROM imported_chapters c JOIN reader_archives a ON a.chapter_id=c.chapter_id WHERE c.volume IS NULL`,
        )
        .all() as { chapter_id: number; payload: string }[];
      for (const row of descriptors) {
        const c = JSON.parse(row.payload);
        const volume = chapterVolume(c.name ?? '', c.volume);
        if (volume !== null)
          database
            .prepare('UPDATE imported_chapters SET volume=? WHERE chapter_id=?')
            .run(volume, row.chapter_id);
      }
      database.pragma('user_version = 12');
    }
  })();
}
/** Only explicitly indexed complete volume archives can suppress missing chapters. */
export function ownedVolumeNumbers(tracked: TrackedMedia): Set<number> {
  return new Set(
    tracked.ownedVolumes ?? kavitaMatcher()(tracked.media, tracked.kavitaSeriesId)?.volumes ?? [],
  );
}

/** Reversible per-work inventory declarations; existing progress/files are untouched. */
export function migrateV15(database: Database.Database) {
  database.transaction(() => {
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (!columns.some((c) => c.name === 'volume_override_json'))
      database.exec('ALTER TABLE tracked_media ADD COLUMN volume_override_json TEXT');
    if (Number(database.pragma('user_version', { simple: true })) < 15)
      database.pragma('user_version = 15');
  })();
}

/** Retain previously stored cover bytes while removing enrichment from their identity. */
export function migrateV16(database: Database.Database) {
  database.transaction(() => {
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (!columns.some((c) => c.name === 'favorite'))
      database.exec(
        'ALTER TABLE tracked_media ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1))',
      );
    if (Number(database.pragma('user_version', { simple: true })) < 16) {
      for (const table of ['stored_covers', 'resolved_covers', 'kavita_cover_status'])
        database.exec(`UPDATE ${table} SET context=json_array(
          json_extract(context,'$[0]'),json_extract(context,'$[1]'),json_extract(context,'$[2]'))
          WHERE CASE WHEN json_valid(context) THEN json_array_length(context)>3 ELSE 0 END`);
      database.pragma('user_version=16');
    }
  })();
}

/** Works the user joined by hand (a sequel series, films): member → root; additive. */
export function migrateV19(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS work_links (
      member TEXT PRIMARY KEY, root TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS work_links_root ON work_links(root);`);
    if (Number(database.pragma('user_version', { simple: true })) < 19)
      database.pragma('user_version=19');
  })();
}
/**
 * Anime sheets are rebuilt once: seasons now keep to their own episodes and a "Part 2" keeps
 * its season's number. Cached sheets and works (metadata only) are dropped, nothing else.
 */
export function migrateV21(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 21) return;
    database.exec(
      "DELETE FROM metadata_cache WHERE key LIKE 'detail:anilist:%' OR key LIKE 'anime-franchise:%'",
    );
    database.pragma('user_version=21');
  })();
}
/**
 * What "finished" covered was first recorded while some works still had one season (before the
 * TVDB seasons): recorded again once, from the complete works.
 */
export function migrateV26(database: Database.Database) {
  database.transaction(() => {
    // A followed work stores what lists and cards use: never a sheet's recommendations,
    // relations, episodes or tags (they made the library list weigh megabytes). Whatever path
    // writes a work, the trigger trims it.
    const heavy = SHEET_ONLY_KEYS.map((k) => `'$.${k}'`).join(',');
    const present = SHEET_ONLY_KEYS.map(
      (k) => `json_type(NEW.media_json,'$.${k}') IS NOT NULL`,
    ).join(' OR ');
    database.exec(`CREATE TRIGGER IF NOT EXISTS tracked_media_trim_insert
      AFTER INSERT ON tracked_media WHEN ${present}
      BEGIN UPDATE tracked_media SET media_json=json_remove(media_json,${heavy}) WHERE id=NEW.id; END;
      CREATE TRIGGER IF NOT EXISTS tracked_media_trim_update
      AFTER UPDATE OF media_json ON tracked_media WHEN ${present}
      BEGIN UPDATE tracked_media SET media_json=json_remove(media_json,${heavy}) WHERE id=NEW.id; END;`);
    if (Number(database.pragma('user_version', { simple: true })) >= 26) return;
    database.exec(`UPDATE tracked_media SET media_json=json_remove(media_json,${heavy})
      WHERE ${present.replaceAll('NEW.', '')}`);
    // What "finished" covered was first recorded while some works still had one season
    // (before the TVDB seasons): recorded again from the complete works.
    database.exec(
      'UPDATE tracked_media SET completed_through=NULL WHERE completed_through IS NOT NULL',
    );
    database.pragma('user_version=26');
  })();
}
/**
 * The user's rankings: automatic (rated works, best first, equal scores in the user's order) or
 * hand-made (the user's works in the user's order). One automatic ranking per kind exists
 * implicitly; its row (name NULL) only keeps the order of equal scores once the user sets it.
 */
export function migrateV27(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS rankings (
        id INTEGER PRIMARY KEY, name TEXT, kind TEXT, mode TEXT NOT NULL CHECK(mode IN ('auto','manual')),
        size INTEGER CHECK(size IS NULL OR size BETWEEN 1 AND 1000), created_at TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS rankings_builtin ON rankings(kind) WHERE name IS NULL;
      CREATE TABLE IF NOT EXISTS ranking_items (
        ranking_id INTEGER NOT NULL REFERENCES rankings(id) ON DELETE CASCADE,
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, PRIMARY KEY(ranking_id, tracked_id));`);
    if (Number(database.pragma('user_version', { simple: true })) < 27)
      database.pragma('user_version=27');
  })();
}
/**
 * The user's lists: named, ranked or not, any works of the library in the user's order. The
 * favorites are the one system list, kept in step with `tracked_media.favorite` by triggers
 * whatever path changes the flag. Hand-made rankings become ranked lists; the automatic rankings
 * (by rating) stay rankings.
 */
export function migrateV28(database: Database.Database) {
  database.transaction(() => {
    const now = new Date().toISOString();
    database.exec(`CREATE TABLE IF NOT EXISTS lists (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        kind TEXT, ranked INTEGER NOT NULL DEFAULT 1 CHECK(ranked IN (0,1)),
        layout TEXT NOT NULL DEFAULT 'list' CHECK(layout IN ('list','grid','tiers')),
        system TEXT UNIQUE CHECK(system IS NULL OR system IN ('favorites')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS list_items (
        list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        tier TEXT CHECK(tier IS NULL OR tier IN ('S','A','B','C','D')),
        note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL,
        PRIMARY KEY(list_id, tracked_id));
      CREATE INDEX IF NOT EXISTS list_items_tracked ON list_items(tracked_id);
      DROP TRIGGER IF EXISTS favorites_list_insert;
      CREATE TRIGGER favorites_list_insert AFTER INSERT ON tracked_media WHEN NEW.favorite=1 BEGIN
        INSERT OR IGNORE INTO list_items(list_id,tracked_id,position,added_at)
          SELECT l.id, NEW.id,
            COALESCE((SELECT MAX(position) FROM list_items WHERE list_id=l.id),-1)+1,
            strftime('%Y-%m-%dT%H:%M:%fZ','now')
          FROM lists l WHERE l.system='favorites';
      END;
      DROP TRIGGER IF EXISTS favorites_list_add;
      CREATE TRIGGER favorites_list_add AFTER UPDATE OF favorite ON tracked_media
        WHEN NEW.favorite=1 AND OLD.favorite IS NOT 1 BEGIN
        INSERT OR IGNORE INTO list_items(list_id,tracked_id,position,added_at)
          SELECT l.id, NEW.id,
            COALESCE((SELECT MAX(position) FROM list_items WHERE list_id=l.id),-1)+1,
            strftime('%Y-%m-%dT%H:%M:%fZ','now')
          FROM lists l WHERE l.system='favorites';
      END;
      DROP TRIGGER IF EXISTS favorites_list_remove;
      CREATE TRIGGER favorites_list_remove AFTER UPDATE OF favorite ON tracked_media
        WHEN NEW.favorite IS NOT 1 AND OLD.favorite=1 BEGIN
        DELETE FROM list_items WHERE tracked_id=NEW.id
          AND list_id=(SELECT id FROM lists WHERE system='favorites');
      END;`);
    if (Number(database.pragma('user_version', { simple: true })) >= 28) return;
    database
      .prepare(
        "INSERT OR IGNORE INTO lists(name,ranked,system,created_at,updated_at) VALUES('',1,'favorites',?,?)",
      )
      .run(now, now);
    const favorites = (
      database.prepare("SELECT id FROM lists WHERE system='favorites'").get() as { id: number }
    ).id;
    // Liked works keep the order they were liked in (then by title).
    database
      .prepare(
        `INSERT OR IGNORE INTO list_items(list_id,tracked_id,position,added_at)
         SELECT ?, id, ROW_NUMBER() OVER (ORDER BY created_at, title) - 1, ?
         FROM tracked_media WHERE favorite=1`,
      )
      .run(favorites, now);
    const manual = database
      .prepare("SELECT id,name,kind,created_at FROM rankings WHERE mode='manual' ORDER BY id")
      .all() as { id: number; name: string | null; kind: string | null; created_at: string }[];
    for (const r of manual) {
      const id = Number(
        database
          .prepare('INSERT INTO lists(name,kind,ranked,created_at,updated_at) VALUES(?,?,1,?,?)')
          .run(r.name ?? '', r.kind, r.created_at, now).lastInsertRowid,
      );
      database
        .prepare(
          `INSERT INTO list_items(list_id,tracked_id,position,added_at)
           SELECT ?, tracked_id, position, ? FROM ranking_items WHERE ranking_id=?`,
        )
        .run(id, now, r.id);
    }
    database.exec("DELETE FROM rankings WHERE mode='manual'");
    database.pragma('user_version=28');
  })();
}
/**
 * Tier lists are their own kind of list (layout `tiers`), no longer a way to show a list: the
 * favorites go back to a plain list; other lists shown as tiers stay tier lists.
 */
export function migrateV29(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 29) return;
    database.exec("UPDATE lists SET layout='list' WHERE system IS NOT NULL AND layout='tiers'");
    database.pragma('user_version=29');
  })();
}
/**
 * A tier list's rows are its own (`list_tiers`: label, color, order): the fixed S–D check on
 * `list_items.tier` goes (the table is rebuilt), and existing tier lists get S–D as rows.
 */
export function migrateV30(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS list_tiers (
        list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        id TEXT NOT NULL, label TEXT NOT NULL, color TEXT NOT NULL, position INTEGER NOT NULL,
        PRIMARY KEY(list_id, id));`);
    if (Number(database.pragma('user_version', { simple: true })) >= 30) return;
    // The favorites triggers name list_items: out of the way while it is rebuilt.
    database.exec(`DROP TRIGGER IF EXISTS favorites_list_insert;
      DROP TRIGGER IF EXISTS favorites_list_add;
      DROP TRIGGER IF EXISTS favorites_list_remove;`);
    database.exec(`CREATE TABLE list_items_v30 (
        list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, tier TEXT, note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL,
        PRIMARY KEY(list_id, tracked_id));
      INSERT INTO list_items_v30 SELECT list_id,tracked_id,position,tier,note,added_at FROM list_items;
      DROP TABLE list_items;
      ALTER TABLE list_items_v30 RENAME TO list_items;
      CREATE INDEX IF NOT EXISTS list_items_tracked ON list_items(tracked_id);`);
    const insert = database.prepare(
      'INSERT OR IGNORE INTO list_tiers(list_id,id,label,color,position) VALUES(?,?,?,?,?)',
    );
    for (const { id } of database.prepare("SELECT id FROM lists WHERE layout='tiers'").all() as {
      id: number;
    }[])
      DEFAULT_TIERS.forEach((t, i) => insert.run(id, t.id, t.label, t.color, i));
    // Recreates the favorites triggers (its tables exist, its version is passed).
    migrateV28(database);
    database.pragma('user_version=30');
  })();
}
/** Kavita entries linked by hand to chapters or volumes of a work (`tracked_media.kavita_map`). */
export function migrateV31(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 31) return;
    const columns = database.prepare('PRAGMA table_info(tracked_media)').all() as {
      name: string;
    }[];
    if (!columns.some((c) => c.name === 'kavita_map'))
      database.exec('ALTER TABLE tracked_media ADD COLUMN kavita_map TEXT');
    database.pragma('user_version=31');
  })();
}
/** Stash: the index of groups and scenes, and the Stash item a work is linked to by hand. */
export function migrateV32(database: Database.Database) {
  database.transaction(() => {
    database.exec(
      'CREATE TABLE IF NOT EXISTS stash_items (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    if (Number(database.pragma('user_version', { simple: true })) >= 32) return;
    const columns = database.prepare('PRAGMA table_info(tracked_media)').all() as {
      name: string;
    }[];
    if (!columns.some((c) => c.name === 'stash_link'))
      database.exec('ALTER TABLE tracked_media ADD COLUMN stash_link TEXT');
    database.pragma('user_version=32');
  })();
}
/**
 * What video extensions declared as their sections (their own kinds), remembered so they exist
 * after a restart; seeded from the works already filed under one.
 */
export function migrateV33(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS extension_sections (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, adult INTEGER NOT NULL DEFAULT 0,
      addons TEXT NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0)`);
    if (Number(database.pragma('user_version', { simple: true })) >= 33) return;
    database.exec(`INSERT OR IGNORE INTO extension_sections(id,name,adult,addons)
      SELECT json_extract(media_json,'$.extensionSection.id'), json_extract(media_json,'$.extensionSection.name'),
        MAX(COALESCE(json_extract(media_json,'$.adult'),0)), '[]'
      FROM tracked_media WHERE json_extract(media_json,'$.extensionSection.id') IS NOT NULL
        AND json_extract(media_json,'$.extensionSection.name') IS NOT NULL
      GROUP BY json_extract(media_json,'$.extensionSection.id')`);
    database.pragma('user_version=33');
  })();
}
/**
 * One table for every integration's links of a work (Jellyfin, Stash…), replacing a column per
 * integration; the existing links move into it.
 */
export function migrateV34(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS integration_links (
      tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
      integration TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY(tracked_id, integration))`);
    if (Number(database.pragma('user_version', { simple: true })) >= 34) return;
    const columns = (
      database.prepare('PRAGMA table_info(tracked_media)').all() as { name: string }[]
    ).map((c) => c.name);
    if (columns.includes('jellyfin_link'))
      database.exec(`INSERT OR IGNORE INTO integration_links(tracked_id,integration,value)
        SELECT id,'jellyfin',jellyfin_link FROM tracked_media WHERE jellyfin_link IS NOT NULL`);
    if (columns.includes('stash_link'))
      database.exec(`INSERT OR IGNORE INTO integration_links(tracked_id,integration,value)
        SELECT id,'stash',json_quote(stash_link) FROM tracked_media WHERE stash_link IS NOT NULL`);
    database.pragma('user_version=34');
  })();
}
/** A list made for one section of the extension kind (as its extension declares it). */
export function migrateV35(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 35) return;
    const columns = (database.prepare('PRAGMA table_info(lists)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    if (columns.length && !columns.includes('section'))
      database.exec('ALTER TABLE lists ADD COLUMN section TEXT');
    database.pragma('user_version=35');
  })();
}
/** Parts of a catalog sheet that a followed work never stores. */
const SHEET_ONLY_KEYS = [
  'recommendations',
  'relations',
  'video',
  'tags',
  'credits',
  'jellyfin',
  'stash',
  'pending',
  'partial',
  'workOf',
  'mine',
  'staff',
  'externalLinks',
] as const;
/** Anime works rebuilt once more: some were built before the offline id map was loaded. */
export function migrateV25(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 25) return;
    database.exec(
      "DELETE FROM metadata_cache WHERE key LIKE 'detail:anilist:%' OR key LIKE 'anime-franchise:%' OR key LIKE 'anime-season-of:%'",
    );
    database.pragma('user_version=25');
  })();
}
/** Anime works rebuilt once: a show's seasons now also come from TVDB (sequels through an OVA). */
export function migrateV24(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 24) return;
    database.exec(
      "DELETE FROM metadata_cache WHERE key LIKE 'detail:anilist:%' OR key LIKE 'anime-franchise:%' OR key LIKE 'anime-season-of:%'",
    );
    database.pragma('user_version=24');
  })();
}
/**
 * What "finished" covered: the work's length when it was finished (episodes aired, chapters or
 * volumes out). Later releases are new to see. Filled on the next list with the length known
 * then, cleared whenever the status changes (a trigger, whatever path changed it).
 */
export function migrateV23(database: Database.Database) {
  database.transaction(() => {
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (!columns.some((c) => c.name === 'completed_through'))
      database.exec('ALTER TABLE tracked_media ADD COLUMN completed_through INTEGER');
    database.exec(`CREATE TRIGGER IF NOT EXISTS completed_through_reset
      AFTER UPDATE OF status ON tracked_media WHEN NEW.status IS NOT OLD.status
      BEGIN UPDATE tracked_media SET completed_through=NULL WHERE id=NEW.id; END;`);
    if (Number(database.pragma('user_version', { simple: true })) < 23)
      database.pragma('user_version=23');
  })();
}
/** Anime sheets rebuilt once more: seasons not aired yet leave them, Jellyfin seasons map to parts. */
export function migrateV22(database: Database.Database) {
  database.transaction(() => {
    if (Number(database.pragma('user_version', { simple: true })) >= 22) return;
    database.exec(
      "DELETE FROM metadata_cache WHERE key LIKE 'detail:anilist:%' OR key LIKE 'anime-franchise:%'",
    );
    database.pragma('user_version=22');
  })();
}
/** The user's own score of a work, out of 10 in half points; additive. */
export function migrateV20(database: Database.Database) {
  database.transaction(() => {
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (!columns.some((c) => c.name === 'rating'))
      database.exec(
        'ALTER TABLE tracked_media ADD COLUMN rating REAL CHECK(rating IS NULL OR (rating>=0.5 AND rating<=10))',
      );
    if (Number(database.pragma('user_version', { simple: true })) < 20)
      database.pragma('user_version=20');
  })();
}
/** Jellyfin index (one row per series) and a per-work manual link; additive and idempotent. */
export function migrateV18(database: Database.Database) {
  database.transaction(() => {
    database.exec(
      'CREATE TABLE IF NOT EXISTS jellyfin_series (series_id TEXT PRIMARY KEY, payload TEXT NOT NULL);',
    );
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (columns.length && !columns.some((c) => c.name === 'jellyfin_link'))
      database.exec('ALTER TABLE tracked_media ADD COLUMN jellyfin_link TEXT');
    if (Number(database.pragma('user_version', { simple: true })) < 18)
      database.pragma('user_version=18');
  })();
}
/** Translation jobs sent to a TraDoc instance; additive and idempotent. */
export function migrateV17(database: Database.Database) {
  database.transaction(() => {
    database.exec(`CREATE TABLE IF NOT EXISTS translation_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracked_id INTEGER NOT NULL REFERENCES tracked_media(id) ON DELETE CASCADE,
      kavita_path TEXT NOT NULL, file_name TEXT NOT NULL,
      source_lang TEXT NOT NULL, target_lang TEXT NOT NULL, provider TEXT, model TEXT,
      mode TEXT NOT NULL CHECK(mode IN ('replace','separate')),
      state TEXT NOT NULL, progress REAL, error TEXT, remote_id TEXT,
      output_path TEXT, backup_path TEXT, next_check_at INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS translation_jobs_tracked ON translation_jobs(tracked_id);`);
    if (Number(database.pragma('user_version', { simple: true })) < 17)
      database.pragma('user_version=17');
  })();
}

export function migrateV13(database: Database.Database) {
  database.transaction(() => {
    const columns = database.pragma('table_info(tracked_media)') as { name: string }[];
    if (!columns.some((c) => c.name === 'kavita_cover_sync'))
      database.exec(
        'ALTER TABLE tracked_media ADD COLUMN kavita_cover_sync INTEGER NOT NULL DEFAULT 1 CHECK(kavita_cover_sync IN (0,1))',
      );
    database.exec(`CREATE TABLE IF NOT EXISTS local_reader_chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, media_id TEXT NOT NULL, number REAL NOT NULL,
      UNIQUE(media_id,number));`);
    if (Number(database.pragma('user_version', { simple: true })) < 13) {
      database
        .prepare(
          "DELETE FROM worker_state WHERE key IN ('kavita_full_sync','kavita_index_context')",
        )
        .run();
      database.pragma('user_version = 13');
    }
  })();
}
