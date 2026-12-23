import { expect, it } from 'vitest';
import {
  changesFrom,
  readSourceView,
  valuesFrom,
  writeSourceView,
  type SourceView,
} from '@/lib/client/source-browse';
import type { SourceFilter } from '@/types/shared';

const filters: SourceFilter[] = [
  { kind: 'select', position: 0, name: 'Status', values: ['All', 'Ongoing'], default: 0 },
  { kind: 'checkbox', position: 1, name: 'Complete', default: true },
  {
    kind: 'group',
    position: 2,
    name: 'Genres',
    filters: [{ kind: 'tristate', position: 4, name: 'Action', default: 'IGNORE' }],
  },
  {
    kind: 'sort',
    position: 3,
    name: 'Sort',
    values: ['Title', 'Date'],
    default: { index: 0, ascending: true },
  },
];

const roundTrip = (view: SourceView) => {
  const params = new URLSearchParams('lang=fr');
  writeSourceView(params, view);
  return { view: readSourceView(new URLSearchParams(params.toString())), params };
};

it('keeps the mode, the search and the filters through the address', () => {
  const values = { '0': 1, '1': false, '2.4': 'EXCLUDE', '3': { index: 1, ascending: false } };
  const changes = changesFrom(filters, values);
  const view: SourceView = { mode: 'SEARCH', query: 'blue box', changes };
  expect(roundTrip(view).view).toEqual(view);
  // The controls show the same choices again.
  expect(valuesFrom(changes)).toEqual(values);
});

it('leaves the default view out of the address, and other parameters alone', () => {
  const { params } = roundTrip({ mode: 'POPULAR', query: '', changes: [] });
  expect(params.toString()).toBe('lang=fr');
  expect(roundTrip({ mode: 'LATEST', query: '', changes: [] }).view.mode).toBe('LATEST');
});

it('ignores a broken filters parameter', () => {
  for (const filters of ['{', '3', '[null,{"position":"x"},{"position":1,"groupChange":2}]'])
    expect(readSourceView(new URLSearchParams({ mode: 'search', filters }))).toEqual({
      mode: 'SEARCH',
      query: '',
      changes: [],
    });
});
