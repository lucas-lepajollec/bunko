'use client';
import { useState } from 'react';
import type { UnifiedMedia } from '@/types/shared';

export interface StableOptions<T> {
  /**
   * Other names of the same item. A slot follows its work when a slower answer gives it another
   * identity (a season replaced by its whole work, two catalogs merged) instead of losing it.
   */
  aliasesOf?: (item: T) => readonly string[];
  /** Keep the slots whose item left the answer: removing one would pull every later card back. */
  retain?: boolean;
}

/**
 * Pure append-only order: what is on screen keeps its exact slot (with fresh data in place) and
 * what arrives later is added underneath, in the server's own order.
 */
export function mergeStable<T>(
  shown: readonly T[],
  items: readonly T[],
  keyOf: (item: T) => string,
  { aliasesOf, retain = false }: StableOptions<T> = {},
): T[] {
  const left = new Map<string, T>();
  for (const item of items) if (!left.has(keyOf(item))) left.set(keyOf(item), item);
  // Exact identities first: an alias never takes the item another slot already shows.
  const slots = shown.map((old) => {
    const item = left.get(keyOf(old));
    if (item !== undefined) left.delete(keyOf(old));
    return { old, item };
  });
  if (aliasesOf && left.size && slots.some((slot) => slot.item === undefined)) {
    const byAlias = new Map<string, T>();
    for (const item of left.values())
      for (const alias of [keyOf(item), ...aliasesOf(item)])
        if (!byAlias.has(alias)) byAlias.set(alias, item);
    for (const slot of slots) {
      if (slot.item !== undefined) continue;
      for (const alias of [keyOf(slot.old), ...aliasesOf(slot.old)]) {
        const item = byAlias.get(alias);
        if (item === undefined || !left.has(keyOf(item))) continue;
        slot.item = item;
        left.delete(keyOf(item));
        break;
      }
    }
  }
  const kept = slots.flatMap(({ old, item }) =>
    item !== undefined ? [item] : retain ? [old] : [],
  );
  return [...kept, ...left.values()];
}

/**
 * Locks the display order of a progressive list for a given `scopeKey` (active filters, sort,
 * 18+ mode…). Changing `scopeKey` starts again from the server's order. `items` must keep the
 * same objects between renders while the data is unchanged (SWR data does).
 */
export function useStableOrder<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  scopeKey: string,
  options?: StableOptions<T>,
): T[] {
  const [state, setState] = useState<{ scope: string; shown: T[] }>({ scope: scopeKey, shown: [] });
  const before = state.scope === scopeKey ? state.shown : [];
  const next = mergeStable(before, items, keyOf, options);
  const changed = next.length !== before.length || next.some((item, i) => item !== before[i]);
  if (state.scope !== scopeKey || changed) setState({ scope: scopeKey, shown: next });
  return next;
}

/** Every name a work can come back under: catalog ids, then its title for the same type. */
export function workAliases(m: UnifiedMedia): string[] {
  const title = m.title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  return [
    m.id,
    ...(m.anilistId ? [`anilist:${m.anilistId}`] : []),
    ...(m.mangadexId ? [`mangadex:${m.mangadexId}`] : []),
    ...(m.mangaUpdatesId ? [`mangaupdates:${m.mangaUpdatesId}`] : []),
    ...(title ? [`title:${m.type}:${title}`] : []),
  ];
}
