import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChapterRelease } from '@/types/shared';
const directory = mkdtempSync(path.join(tmpdir(), 'bunko-update-scale-'));
process.env.BUNKO_DATA_DIR = path.join(directory, 'state');
process.env.BUNKO_LIBRARY_DIR = path.join(directory, 'library');
process.env.BUNKO_WORKER = 'false';
const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db, listTracked, statement, track, trackedStats } = await import('@/lib/db');
const { emptyMedia } = await import('@/lib/media');
const { updateSettings } = await import('@/lib/settings');
const { runUpdateCheck } = await import('@/lib/updates');

const WORKS = 500;
const FOLLOWED = 100;
const CHAPTERS = 160;
let extra = 0;
beforeAll(() => {
  updateSettings({ suwayomiUrl: 'http://suwayomi.test', autoImportKavita: false });
  for (let i = 0; i < WORKS; i++)
    track({
      media: { ...emptyMedia(`mangaupdates:${900000 + i}`, `Work ${i}`, 'MANGA') },
      status: 'READING',
      ...(i < FOLLOWED
        ? {
            sources: [1, 2].map((n) => ({
              sourceId: String(n),
              sourceName: `Source ${n}`,
              suwayomiMangaId: n * 1000 + i,
            })),
          }
        : {}),
    });
  const insert = db().prepare('INSERT INTO chapter_releases(id,released_at,payload) VALUES(?,?,?)');
  db().transaction(() => {
    for (let i = 0; i < 10_000; i++)
      insert.run(
        `r${i}`,
        new Date(Date.now() - i * 60_000).toISOString(),
        JSON.stringify({
          id: `r${i}`,
          provider: 'mangadex',
          unit: 'chapter',
          chapter: i,
          media: {
            ...emptyMedia(`mangadex:${i}`, `Release ${i}`, 'MANGA'),
            synopsis: 'x'.repeat(300),
          },
        } as unknown as ChapterRelease),
      );
  })();
  vi.stubGlobal('fetch', async (_url: string | URL, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body ?? '{}')) as {
      query: string;
      variables: { input?: { mangaId: number }; id?: number };
    };
    if (query.includes('fetchChapters')) {
      const manga = variables.input!.mangaId;
      return Response.json({
        data: {
          fetchChapters: {
            chapters: Array.from({ length: CHAPTERS + extra }, (_, i) => ({
              id: manga * 1000 + i,
              name: `Chapter ${i + 1}`,
              chapterNumber: i + 1,
              scanlator: null,
              isDownloaded: false,
              uploadDate: String(Date.now()),
            })),
          },
        },
      });
    }
    if (query.includes('isRead'))
      return Response.json({ data: { manga: { chapters: { nodes: [] } } } });
    return Response.json({ data: { manga: null } });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

it('checks every followed work without reading the whole library again for each', async () => {
  await runUpdateCheck(vi.fn());
  extra = 1; // One new chapter per work, as after a day away.
  listTracked();
  const before = trackedStats.rebuilds;
  await runUpdateCheck(vi.fn());
  expect(
    (statement('SELECT COUNT(*) n FROM update_entries').get() as { n: number }).n,
  ).toBeGreaterThanOrEqual(FOLLOWED);
  expect(trackedStats.rebuilds - before).toBeLessThan(20);
}, 120_000);

it('finds the few volume releases among thousands with their own index', () => {
  const plan = statement(
    "EXPLAIN QUERY PLAN SELECT payload FROM chapter_releases WHERE released_at<=? AND (json_extract(payload,'$.unit')='volume' OR json_extract(payload,'$.provider')='royalroad')",
  ).all(new Date().toISOString()) as { detail: string }[];
  expect(plan.map((p) => p.detail).join()).toContain('chapter_releases_progress');
});

it('finds the works using a source series, linked or only offered', async () => {
  const { trackedBySources } = await import('@/lib/db');
  const offered = { sourceId: '9', suwayomiMangaId: 77 };
  const t = track({
    media: {
      ...emptyMedia('mangaupdates:1', 'Offered', 'MANGA'),
      sources: [
        {
          ...offered,
          sourceName: 'Nine',
          title: 'Offered',
          lang: 'fr',
          thumbnailUrl: null,
          mangaUrl: '',
        },
      ],
    } as never,
    status: 'READING',
  });
  expect(trackedBySources([offered])).toEqual([]);
  expect(trackedBySources([offered], true).map((x) => x.id)).toEqual([t.id]);
  // The same number on another source is another series.
  expect(trackedBySources([{ sourceId: '2', suwayomiMangaId: 1000 }])).toEqual([]);
  expect(trackedBySources([{ sourceId: '1', suwayomiMangaId: 1000 }])[0].title).toBe('Work 0');
});
