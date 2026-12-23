import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { DiscoverPage } from '@/types/shared';
import { mergeStable, workAliases } from '@/lib/client/stable-order';
import { clearWarmCovers, isCoverWarm, markCoverWarm } from '@/components/managed-image';
import { safeWebStream } from '@/lib/safe-stream';

const folder = mkdtempSync(path.join(tmpdir(), 'bunko-stable-order-'));
process.env.BUNKO_DATA_DIR = folder;
process.env.BUNKO_LIBRARY_DIR = path.join(folder, 'library');
process.env.BUNKO_WORKER = 'false';

const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db } = await import('@/lib/db');
const { emptyMedia } = await import('@/lib/media');
const { discoverAll } = await import('@/lib/discover-all');

beforeEach(() => {
  db().exec('DELETE FROM metadata_cache');
  clearWarmCovers();
});

afterAll(() => {
  db().close();
  rmSync(folder, { recursive: true, force: true });
});

describe('append-only stable order', () => {
  const ids = (list: { id: string }[]) => list.map((x) => x.id);
  const keyOf = (x: { id: string }) => x.id;

  it('keeps displayed items in their exact slots and appends late interleaved items underneath', () => {
    const at = (id: string, score = 80) => ({ id, score });
    const first = mergeStable([], [at('m1'), at('a1'), at('m2'), at('a2')], keyOf);
    expect(ids(first)).toEqual(['m1', 'a1', 'm2', 'a2']);
    // The server mixes series and films in from the top, and refreshes m1.
    const answer = ['m1', 'a1', 's1', 'f1', 'm2', 'a2', 's2', 'f2'].map((id) =>
      at(id, id === 'm1' ? 91 : 80),
    );
    const second = mergeStable(first, answer, keyOf);
    expect(ids(second)).toEqual(['m1', 'a1', 'm2', 'a2', 's1', 'f1', 's2', 'f2']);
    expect(second[0].score).toBe(91);
    // Same answer again: same objects at the same places, so nothing renders again.
    const third = mergeStable(second, answer, keyOf);
    expect(third.every((item, i) => item === second[i])).toBe(true);
  });

  it('a season replaced by its work, or a work found in another catalog, keeps its slot', () => {
    const work = (id: string, title: string, over = {}) => ({
      ...emptyMedia(id, title, 'ANIME'),
      ...over,
    });
    const shown = [
      work('anilist:3', 'Show Season 3'),
      work('mangadex:x', 'Éden'),
      work('a:9', 'Z'),
    ];
    const seasons: Record<string, string[]> = { 'anilist:1': ['anilist:3'] };
    const next = mergeStable(
      shown,
      [work('tmdb:5', 'New'), work('anilist:1', 'Show'), work('anilist:7', 'Eden'), shown[2]],
      keyOf,
      { aliasesOf: (m) => [...workAliases(m), ...(seasons[m.id] ?? [])], retain: true },
    );
    expect(ids(next)).toEqual(['anilist:1', 'anilist:7', 'a:9', 'tmdb:5']);
  });

  it('an item missing from a later answer leaves no hole when the list retains its slots', () => {
    const shown = ['a', 'b', 'c'].map((id) => ({ id }));
    const answer = ['new', 'a', 'b'].map((id) => ({ id }));
    expect(ids(mergeStable(shown, answer, keyOf, { retain: true }))).toEqual([
      'a',
      'b',
      'c',
      'new',
    ]);
    expect(ids(mergeStable(shown, answer, keyOf))).toEqual(['a', 'b', 'new']);
  });

  it('never shows one item in two slots', () => {
    const shown = [{ id: 'old' }, { id: 'work' }];
    const next = mergeStable(shown, [{ id: 'work' }], keyOf, {
      aliasesOf: (x) => (x.id === 'work' ? ['old'] : []),
      retain: true,
    });
    expect(ids(next)).toEqual(['old', 'work']);
  });
});

describe('warm cover cache and mobile title overflow guards', () => {
  it('tracks warm local covers and clears them on session reset', () => {
    expect(isCoverWarm('/api/covers/1?v=abc')).toBe(false);
    markCoverWarm('/api/covers/1?v=abc');
    expect(isCoverWarm('/api/covers/1?v=abc')).toBe(true);
    clearWarmCovers();
    expect(isCoverWarm('/api/covers/1?v=abc')).toBe(false);
  });

  it('scales long page titles and clips horizontal overflow on mobile', () => {
    const globals = readFileSync('src/app/globals.css', 'utf8');
    const themes = readFileSync('src/app/themes.css', 'utf8');
    expect(globals).toContain('overflow-x: clip');
    expect(themes).toContain('--title-word');
  });
});

describe('atomic stale-while-revalidate in discoverAll', () => {
  it('serves a stale complete snapshot with pending=false and swaps atomically once refreshed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = Date.now();
    vi.setSystemTime(now);
    let version = 1;
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlow = r;
    });
    const providers = {
      fast: async (): Promise<DiscoverPage> => ({
        items: [emptyMedia(`anilist:${version}01`, `Fast v${version}`, 'MANGA')],
        page: 1,
        hasNextPage: false,
      }),
      slow: async (): Promise<DiscoverPage> => {
        if (version > 1) await slowGate;
        return {
          items: [emptyMedia(`tmdb:${version}02`, `Slow v${version}`, 'ANIME')],
          page: 1,
          hasNextPage: false,
        };
      },
    };

    await discoverAll('discover:atomic:test', 1, providers);
    await vi.waitFor(async () => {
      const initial = await discoverAll('discover:atomic:test', 1, providers);
      expect(initial.pending).toBe(false);
      expect(initial.items.map((m) => m.id)).toEqual(['anilist:101', 'tmdb:102']);
    });

    // Expire the 30-minute fresh window.
    version = 2;
    vi.setSystemTime(now + 31 * 60_000);

    // Must serve the complete v1 snapshot immediately with pending=false (no polling, no shift).
    const stale = await discoverAll('discover:atomic:test', 1, providers);
    expect(stale.pending).toBe(false);
    expect(stale.items.map((m) => m.id)).toEqual(['anilist:101', 'tmdb:102']);

    // Once the slow provider completes, the full v2 snapshot replaces v1 atomically.
    releaseSlow();
    await vi.waitFor(async () => {
      const updated = await discoverAll('discover:atomic:test', 1, providers);
      expect(updated.pending).toBe(false);
      expect(updated.items.map((m) => m.id)).toEqual(['anilist:201', 'tmdb:202']);
    });

    vi.useRealTimers();
  });
});

describe('safeWebStream disconnect resilience', () => {
  it('ignores late Node stream chunks and close events after client cancellation', async () => {
    const source = new Readable({ read() {} });
    const web = safeWebStream(source);
    const reader = web.getReader();

    source.push(Buffer.from('hello'));
    const first = await reader.read();
    expect(Buffer.from(first.value!).toString()).toBe('hello');

    await reader.cancel();
    // Late data/end emissions after client cancel must not throw ERR_INVALID_STATE.
    expect(() => {
      source.emit('data', Buffer.from('late'));
      source.emit('end');
      source.emit('close');
    }).not.toThrow();
    expect(source.destroyed).toBe(true);
  });
});
