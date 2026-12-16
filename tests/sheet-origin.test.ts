import { describe, expect, it } from 'vitest';
import { recordMove, sheetOf } from '@/lib/client/sheet-origin';

const sheet = '/title/anilist/30002';

describe('sheet origin', () => {
  it('recognises a work sheet, not its settings', () => {
    expect(sheetOf(`${sheet}?season=2`)).toBe(sheet);
    expect(sheetOf(`${sheet}/settings`)).toBeNull();
    expect(sheetOf('/catalog?kind=manga')).toBeNull();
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
});
