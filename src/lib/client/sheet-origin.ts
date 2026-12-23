/**
 * Where each work sheet and each source page was opened from, so its Back button leaves the place
 * instead of going back into the chapter just read or the work just looked at (the reader returns
 * to the sheet with a link, which makes a new history entry). Keyed by the place's path; kept for
 * the tab's session.
 */
const STORE = 'bunko:sheet-origin';
const MAX_ENTRIES = 60;

export type Origins = Record<string, string>;

const pathOf = (url: string) => url.split(/[?#]/)[0];

/** The page's own path for a work sheet or a source page (query dropped), else null. */
export function placeOf(url: string): string | null {
  const path = pathOf(url);
  return /^\/(?:title\/[^/]+|source)\/[^/]+$/.test(path) ? path : null;
}

/** Pages opened from within the place: they never become its origin. */
function inside(url: string, place: string): boolean {
  const path = pathOf(url);
  return (
    path === place ||
    path.startsWith(`${place}/`) ||
    path.startsWith('/read/') ||
    path.startsWith('/book/') ||
    // Works are opened from a source, never the other way round.
    (place.startsWith('/source/') && path.startsWith('/title/'))
  );
}

/** Origins after a forward move from `from` to `to` (back/forward moves never record one). */
export function recordMove(origins: Origins, from: string | null, to: string): Origins {
  const place = placeOf(to);
  if (!place || !from || inside(from, place)) return origins;
  const next = { ...origins };
  delete next[place];
  next[place] = from;
  // Oldest entries go first: object keys keep insertion order.
  for (const old of Object.keys(next).slice(0, Math.max(0, Object.keys(next).length - MAX_ENTRIES)))
    delete next[old];
  return next;
}

/**
 * How many entries back the origin is in the tab's history (negative), or null when it is not
 * there. Going back to it, rather than opening it again, keeps the phone's own back gesture
 * consistent: it does not return into the work just left.
 */
export function stepsBack(entries: (string | null)[], current: number, origin: string) {
  // The same query can be written two ways (`%20` or `+`).
  const same = (value: string) => {
    const url = new URL(value, 'http://bunko.invalid');
    return `${url.pathname}?${url.searchParams}`;
  };
  const target = same(origin);
  for (let i = Math.min(current, entries.length) - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry && same(entry) === target) return i - current;
  }
  return null;
}

export function loadOrigins(): Origins {
  try {
    return JSON.parse(sessionStorage.getItem(STORE) ?? '{}') as Origins;
  } catch {
    return {};
  }
}

export function saveOrigins(origins: Origins) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(origins));
  } catch {
    /* Private mode or storage blocked: Back falls back to the browser history. */
  }
}

let pending: { skip: true; carryFrom?: string } | null = null;

/** The next move is a return (or a redirect): it must not record an origin. */
export function skipNextMove(carryFrom?: string) {
  pending = { skip: true, carryFrom };
}

/** Read once by the trail when the next move lands. */
export function takePending() {
  const p = pending;
  pending = null;
  return p;
}
