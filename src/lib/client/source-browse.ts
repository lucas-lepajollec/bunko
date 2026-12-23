import type { BrowseRequest, FilterChange, SourceFilter } from '@/types/shared';

/**
 * What a source page shows (mode, search, extension filters), kept in its address: opening a
 * work then coming back, reloading or sharing the link finds the same results.
 */
export interface SourceView {
  mode: BrowseRequest['mode'];
  query: string;
  changes: FilterChange[];
}
export type FilterValues = Record<string, unknown>;
export const filterKey = (path: number[]) => path.join('.');

export function readSourceView(params: { get: (key: string) => string | null }): SourceView {
  const mode = params.get('mode');
  if (mode === 'latest') return { mode: 'LATEST', query: '', changes: [] };
  if (mode !== 'search') return { mode: 'POPULAR', query: '', changes: [] };
  return {
    mode: 'SEARCH',
    query: params.get('q') ?? '',
    changes: parseChanges(params.get('filters')),
  };
}

/** The view's part of the address; the default view (popular) adds nothing. */
export function writeSourceView(params: URLSearchParams, view: SourceView) {
  for (const key of ['mode', 'q', 'filters']) params.delete(key);
  if (view.mode === 'LATEST') params.set('mode', 'latest');
  if (view.mode !== 'SEARCH') return;
  params.set('mode', 'search');
  if (view.query) params.set('q', view.query);
  if (view.changes.length) params.set('filters', JSON.stringify(view.changes));
}

const isChange = (value: unknown): value is FilterChange =>
  typeof value === 'object' &&
  value !== null &&
  Number.isInteger((value as FilterChange).position) &&
  ((value as FilterChange).groupChange === undefined ||
    isChange((value as FilterChange).groupChange));

/** A hand-edited address never breaks the page: what is not a filter change is left out. */
function parseChanges(raw: string | null): FilterChange[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isChange) : [];
  } catch {
    return [];
  }
}

/** Only changed filters are sent, as Suwayomi FilterChangeInput (groups wrap one child change each). */
export function changesFrom(
  filters: SourceFilter[],
  values: FilterValues,
  path: number[] = [],
): FilterChange[] {
  const out: FilterChange[] = [];
  for (const f of filters) {
    const k = filterKey([...path, f.position]);
    if (f.kind === 'group') {
      for (const child of changesFrom(f.filters, values, [...path, f.position]))
        out.push({ position: f.position, groupChange: child });
      continue;
    }
    if (!(k in values)) continue;
    const v = values[k];
    if (f.kind === 'select' && v !== f.default)
      out.push({ position: f.position, selectState: v as number });
    if (f.kind === 'text' && v !== f.default)
      out.push({ position: f.position, textState: v as string });
    if (f.kind === 'checkbox' && v !== f.default)
      out.push({ position: f.position, checkBoxState: v as boolean });
    if (f.kind === 'tristate' && v !== f.default)
      out.push({ position: f.position, triState: v as FilterChange['triState'] });
    if (f.kind === 'sort')
      out.push({ position: f.position, sortState: v as { index: number; ascending: boolean } });
  }
  return out;
}

/** The filter controls' values for changes read back from the address. */
export function valuesFrom(changes: FilterChange[], path: number[] = []): FilterValues {
  const out: FilterValues = {};
  for (const c of changes) {
    const at = [...path, c.position];
    if (c.groupChange) Object.assign(out, valuesFrom([c.groupChange], at));
    else {
      const value = c.selectState ?? c.textState ?? c.checkBoxState ?? c.triState ?? c.sortState;
      if (value !== undefined) out[filterKey(at)] = value;
    }
  }
  return out;
}
