import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(tmpdir(), 'bunko-airing-'));
process.env.BUNKO_DATA_DIR = folder;
process.env.BUNKO_LIBRARY_DIR = path.join(folder, 'library');
process.env.BUNKO_WORKER = 'false';

const { enterFixtureTenant } = await import('./tenant-fixture');
enterFixtureTenant();
const { db } = await import('@/lib/db');
const { airingSnapshot, animeAiring } = await import('@/lib/catalog');

const DAY = 86400_000;
const NOW = Date.parse('2026-12-23T18:30:00Z');
const media = (id: number) => ({
  id,
  type: 'ANIME',
  title: { romaji: `Show ${id}` },
  synonyms: [],
  coverImage: {},
  genres: [],
  staff: { edges: [] },
  popularity: 9_000,
});
let calls: { from: number; to: number }[];
let answer: () => Promise<Response> | Response | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  db().exec('DELETE FROM metadata_cache');
  calls = [];
  answer = () => null;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { variables } = JSON.parse(String(init.body));
    calls.push(variables);
    const special = await answer();
    if (special) return special;
    // One episode at noon each day.
    const noon = variables.from + 1 + 12 * 3600;
    return Response.json({
      data: {
        Page: {
          pageInfo: { hasNextPage: false },
          airingSchedules: [{ episode: 1, airingAt: noon, media: media(Math.floor(noon / 86400)) }],
        },
      },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => {
  db().close();
  rmSync(folder, { recursive: true, force: true });
});
const week = () => [new Date(Math.floor(NOW / DAY) * DAY - 6 * DAY), new Date()] as const;
const settle = async () => {
  for (let i = 0; i < 20; i++) {
    const state = await airingSnapshot(...week(), []);
    if (!state.pending) return state;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('never settled');
};

describe('anime airing schedule', () => {
  it('reads each day once, however often and whenever the view is opened', async () => {
    const first = await settle();
    expect(first).toMatchObject({ pending: false, partial: false });
    expect(first.airing).toHaveLength(7);
    expect(calls).toHaveLength(7);
    vi.setSystemTime(NOW + 61_000);
    expect((await airingSnapshot(...week(), [])).airing).toHaveLength(7);
    // Home and planning share the same days.
    expect(await animeAiring(...week(), [], false)).toHaveLength(7);
    expect(calls).toHaveLength(7);
  });

  it('says it is loading instead of answering that nothing came out', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    answer = async () => {
      await gate;
      return null as unknown as Response;
    };
    const state = await airingSnapshot(...week(), []);
    expect(state).toMatchObject({ airing: [], pending: true });
    expect(calls.length).toBeLessThanOrEqual(2);
    release();
    expect((await settle()).airing).toHaveLength(7);
  });

  it('newest days show first, without a hole in between', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    answer = async () => {
      if (calls.length === 2) await gate;
      return null as unknown as Response;
    };
    await airingSnapshot(...week(), []);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const state = await airingSnapshot(...week(), []);
    expect(state.pending).toBe(true);
    expect(state.airing.map((a) => a.airingAt.slice(0, 10))).toEqual(['2026-12-23']);
    release();
    expect((await settle()).airing).toHaveLength(7);
  });

  it('a refusal is reported as partial, then tried again by itself', async () => {
    answer = () => new Response('{}', { status: 400 });
    const refused = await settle();
    expect(refused).toMatchObject({ airing: [], pending: false, partial: true });
    answer = () => null;
    const before = calls.length;
    await airingSnapshot(...week(), []);
    expect(calls).toHaveLength(before);
    vi.setSystemTime(NOW + 31_000);
    const back = await settle();
    expect(back.partial).toBe(false);
    expect(back.airing).toHaveLength(7);
  });
});
