import { afterAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const folder = mkdtempSync(path.join(tmpdir(), 'bunko-continue-'));
process.env.BUNKO_DATA_DIR = folder;
process.env.BUNKO_LIBRARY_DIR = path.join(folder, 'library');
process.env.BUNKO_WORKER = 'false';
const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db, track } = await import('@/lib/db');
const { emptyMedia } = await import('@/lib/media');
const { updateSettings } = await import('@/lib/settings');
const { saveContinue, hideContinue, continueItems } = await import('@/lib/continue');
afterAll(() => {
  db().close();
  rmSync(folder, { recursive: true, force: true });
});
const media = (id: string, title: string, type: 'MANGA' | 'ANIME', adult = false) => ({
  id,
  title,
  coverUrl: null,
  type,
  format: null,
  origin: null,
  adult,
  color: null,
});

it('lists what was started anywhere, followed or not, newest first, per 18+ preference', async () => {
  saveContinue({
    media: media('suwayomi:5', 'Read Untracked', 'MANGA'),
    kind: 'read',
    label: 'Chapter 3',
    href: '/read/42?media=suwayomi%3A5',
    position: 0.5,
  });
  await new Promise((r) => setTimeout(r, 5));
  saveContinue({
    media: media('tmdbtv:9', 'Watched Untracked', 'ANIME'),
    kind: 'watch',
    label: 'S1 · Ep. 2',
    href: '/title/tmdb/tv-9?play=0.2',
    position: 0.3,
  });
  await new Promise((r) => setTimeout(r, 5));
  saveContinue({
    media: media('anilist:77', 'Adult Work', 'MANGA', true),
    kind: 'read',
    label: 'Chapter 1',
    href: '/read/7?media=anilist%3A77',
    position: 0.1,
  });
  expect(continueItems().map((i) => i.media.title)).toEqual([
    'Watched Untracked',
    'Read Untracked',
  ]);
  updateSettings({ adultContent: true });
  expect(continueItems()[0].media.title).toBe('Adult Work');
  updateSettings({ adultMode: true });
  expect(continueItems().map((i) => i.media.title)).toEqual(['Adult Work']);
  updateSettings({ adultContent: false });

  // Removed from the row until something new is started in it.
  hideContinue('suwayomi:5');
  expect(continueItems().map((i) => i.media.id)).not.toContain('suwayomi:5');
  saveContinue({
    media: media('suwayomi:5', 'Read Untracked', 'MANGA'),
    kind: 'read',
    label: 'Chapter 4',
    href: '/read/43?media=suwayomi%3A5',
    position: 0.1,
  });
  expect(continueItems()[0]).toMatchObject({ label: 'Chapter 4' });

  // A followed work finished in the library leaves the row.
  const done = track({
    media: { ...emptyMedia('tmdbtv:9', 'Watched Untracked', 'ANIME') },
    status: 'COMPLETED',
  });
  expect(done.status).toBe('COMPLETED');
  expect(continueItems().map((i) => i.media.id)).not.toContain('tmdbtv:9');
});

it('keeps the wide artwork of a work started anywhere (landscape resume cards)', () => {
  saveContinue({
    media: { ...media('anilist:500', 'Wide Art', 'ANIME'), bannerUrl: 'https://img.example/b.jpg' },
    kind: 'watch',
    label: 'ep:2',
    href: '/title/anilist/500?play=0.2',
    position: 0.2,
  });
  saveContinue({
    media: media('anilist:501', 'No Art', 'MANGA'),
    kind: 'read',
    label: 'ch:4',
    href: '/read/9?media=anilist%3A501',
    position: 0.4,
  });
  const byId = new Map(continueItems().map((i) => [i.media.id, i.media]));
  expect(byId.get('anilist:500')?.bannerUrl).toBe('https://img.example/b.jpg');
  expect(byId.get('anilist:501')?.bannerUrl).toBeNull();
});

it('splits mid-way resume items from finished works with a next episode or chapter', async () => {
  // 1. Mid-episode -> resume
  saveContinue({
    media: media('anilist:601', 'Mid Episode', 'ANIME'),
    kind: 'watch',
    label: 'ep:2',
    href: '/title/anilist/601?play=0.2',
    position: 0.45,
  });
  // 2. Finished episode queued to next (position 0) -> next
  saveContinue({
    media: media('anilist:602', 'Queued Next Ep', 'ANIME'),
    kind: 'watch',
    label: 'ep:4',
    href: '/title/anilist/602?play=0.4',
    position: 0,
  });
  // 3. Finished chapter (position 1) with no suite -> neither row
  saveContinue({
    media: media('suwayomi:603', 'Finished Single', 'MANGA'),
    kind: 'read',
    label: 'ch:1',
    href: '/read/603?media=suwayomi%3A603',
    position: 1,
  });

  // 4. Tracked anime with ep 5 finished and 12 released -> next (ep:6)
  const trackedAnime = track({
    media: { ...emptyMedia('anilist:604', 'Tracked Anime Suite', 'ANIME'), episodes: 12 },
    status: 'READING',
  });
  db()
    .prepare('UPDATE tracked_media SET last_read=?, last_read_at=?, released=? WHERE id=?')
    .run(5, new Date().toISOString(), 12, trackedAnime.id);

  // 5. Tracked anime caught up (12 / 12) -> neither row
  const caughtUp = track({
    media: { ...emptyMedia('anilist:605', 'Caught Up Anime', 'ANIME'), episodes: 12 },
    status: 'READING',
  });
  db()
    .prepare('UPDATE tracked_media SET last_read=?, last_read_at=?, released=? WHERE id=?')
    .run(12, new Date().toISOString(), 12, caughtUp.id);

  // 6. Tracked manga stopped mid-chapter with more chapters released -> resume only (no duplicate)
  const midManga = track({
    media: { ...emptyMedia('anilist:606', 'Mid Manga', 'MANGA'), chapters: 30 },
    status: 'READING',
  });
  const nowIso = new Date().toISOString();
  db()
    .prepare('UPDATE tracked_media SET last_read=?, last_read_at=?, released=? WHERE id=?')
    .run(10, nowIso, 30, midManga.id);
  db()
    .prepare(
      'INSERT INTO reader_progress(media_id,chapter_id,number,page,page_count,updated_at) VALUES(?,?,?,?,?,?)',
    )
    .run('anilist:606', 1100, 11, 4, 20, nowIso);

  // 7. Tracked manga finished on the last page of ch. 10, with 30 released -> next (ch:11)
  const doneChapterManga = track({
    media: { ...emptyMedia('anilist:607', 'Finished Chapter Suite', 'MANGA'), chapters: 30 },
    status: 'READING',
  });
  db()
    .prepare('UPDATE tracked_media SET last_read=?, last_read_at=?, released=? WHERE id=?')
    .run(10, nowIso, 30, doneChapterManga.id);
  db()
    .prepare(
      'INSERT INTO reader_progress(media_id,chapter_id,number,page,page_count,updated_at) VALUES(?,?,?,?,?,?)',
    )
    .run('anilist:607', 1000, 10, 19, 20, nowIso);

  const byId = new Map(continueItems().map((i) => [i.media.id, i]));
  expect(byId.get('anilist:601')).toMatchObject({ stage: 'resume', position: 0.45 });
  expect(byId.get('anilist:602')).toMatchObject({
    stage: 'next',
    label: 'ep:4',
    href: '/title/anilist/602?play=0.4',
    position: null,
  });
  expect(byId.has('suwayomi:603')).toBe(false);
  expect(byId.get('anilist:604')).toMatchObject({
    stage: 'next',
    label: 'ep:6',
    href: '/title/anilist/604?play=next',
    position: null,
  });
  expect(byId.has('anilist:605')).toBe(false);
  expect(byId.get('anilist:606')).toMatchObject({ stage: 'resume', label: 'ch:11' });
  expect(byId.get('anilist:607')).toMatchObject({ stage: 'next', label: 'ch:11', position: null });

  // 8. Dismissing a tracked next-up work hides it until newer progress arrives.
  await new Promise((r) => setTimeout(r, 5));
  hideContinue('anilist:604');
  expect(continueItems().some((i) => i.media.id === 'anilist:604')).toBe(false);
});
