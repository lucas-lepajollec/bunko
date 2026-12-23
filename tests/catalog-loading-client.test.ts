import { expect, it } from 'vitest';
import { catalogLoading, releasesLoading } from '@/lib/client/catalog-loading';
const page = { items: [], page: 1, hasNextPage: false };
it('replaces a retained pending state with a partial error and slows retries after failure', () => {
  expect(catalogLoading([{ ...page, pending: true }], true)).toEqual({
    pending: false,
    partial: true,
    interval: 30_000,
  });
});
it('continues adding successful lanes quickly and retries incomplete results after provider cooldown', () => {
  const degraded = {
    ...page,
    warnings: [{ provider: 'anilist', code: 'METADATA_UNAVAILABLE' as const }],
  };
  expect(catalogLoading([{ ...degraded, pending: true }], false)).toEqual({
    pending: true,
    partial: true,
    interval: 1500,
  });
  expect(catalogLoading([degraded], false)).toEqual({
    pending: false,
    partial: true,
    interval: 30_000,
  });
  expect(catalogLoading([page], false)).toEqual({ pending: false, partial: false, interval: 0 });
});
it('asks again for releases that could not be read, sooner while nothing is on screen', () => {
  const empty = { items: [], nextCursor: null };
  const filled = { items: [{ id: 'a' } as never], nextCursor: null };
  expect(releasesLoading([empty], false).interval).toBe(0);
  expect(releasesLoading([{ ...empty, partial: true }], false)).toEqual({
    pending: false,
    partial: true,
    interval: 10_000,
  });
  expect(releasesLoading([filled, { ...empty, partial: true }], false).interval).toBe(60_000);
  expect(releasesLoading([{ ...empty, pending: true }], false).interval).toBe(1500);
  expect(releasesLoading(undefined, true)).toMatchObject({ partial: true, interval: 10_000 });
});
