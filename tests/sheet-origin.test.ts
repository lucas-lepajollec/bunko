import { describe, expect, it } from 'vitest';
import { placeOf, recordMove, stepsBack } from '@/lib/client/sheet-origin';

const sheet = '/title/anilist/30002';

describe('sheet origin', () => {
  it('recognises a work sheet, not its settings', () => {
    expect(placeOf(`${sheet}?season=2`)).toBe(sheet);
    expect(placeOf(`${sheet}/settings`)).toBeNull();
    expect(placeOf('/catalog?kind=manga')).toBeNull();
  });

  it('records the page a sheet was opened from', () => {
    expect(recordMove({}, '/catalog?kind=manga', sheet)).toEqual({
      [sheet]: '/catalog?kind=manga',
    });
  });

  it('keeps the origin when coming back from the reader or the sheet settings', () => {
    const origins = { [sheet]: '/search?q=berserk' };
    for (const from of [
      `/read/123?media=anilist%3A30002`,
      '/book/abc',
      `${sheet}/settings`,
      `${sheet}?season=2`,
    ])
      expect(recordMove(origins, from, sheet)).toBe(origins);
  });

  it('takes another sheet as origin, and ignores a direct opening', () => {
    expect(recordMove({}, '/title/anilist/1', sheet)).toEqual({ [sheet]: '/title/anilist/1' });
    expect(recordMove({}, null, sheet)).toEqual({});
  });

  it('keeps a bounded number of entries', () => {
    let origins = {};
    for (let i = 0; i < 70; i++) origins = recordMove(origins, '/', `/title/anilist/${i}`);
    expect(Object.keys(origins)).toHaveLength(60);
    expect(origins).not.toHaveProperty('/title/anilist/0');
  });

  it('gives a source page its own origin, kept while its works are looked at', () => {
    const source = '/source/123';
    expect(placeOf(`${source}?mode=latest`)).toBe(source);
    const origins = recordMove({}, '/sources?tab=catalog', source);
    expect(origins).toEqual({ [source]: '/sources?tab=catalog' });
    expect(recordMove(origins, '/title/suwayomi/9', source)).toBe(origins);
    // A work opened from the source goes back to it as it was filtered.
    expect(recordMove({}, `${source}?mode=search&q=blue`, sheet)).toEqual({
      [sheet]: `${source}?mode=search&q=blue`,
    });
  });

  it('finds how far back the origin is, past the chapters read in between', () => {
    const at = (path: string) => `https://bunko.example${path}`;
    const entries = [at('/'), at('/search?q=a%20b'), at(sheet), at('/read/1'), at(sheet)];
    expect(stepsBack(entries, 4, '/search?q=a+b')).toBe(-3);
    expect(stepsBack(entries, 4, '/library')).toBeNull();
    // Only entries before the current one count.
    expect(stepsBack([at('/'), at(sheet), at('/library')], 1, '/library')).toBeNull();
  });
});
