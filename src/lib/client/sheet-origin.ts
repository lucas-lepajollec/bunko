/**
 * Where each work sheet was opened from, so its Back button leaves the work instead of going back
 * into the chapter or book just read (the reader returns to the sheet with a link, which makes a
 * new history entry). Keyed by the sheet's path; kept for the tab's session.
 */
const STORE = 'bunko:sheet-origin';
const MAX_ENTRIES = 60;

export type Origins = Record<string, string>;

/** The sheet's own path for `/title/<provider>/<key>` (query dropped), else null. */
export function sheetOf(url: string): string | null {
  const path = url.split(/[?#]/)[0];
  return /^\/title\/[^/]+\/[^/]+$/.test(path) ? path : null;
}

/** Pages that belong to the work being read: they never become its origin. */
function insideWork(url: string, sheet: string): boolean {
  const path = url.split(/[?#]/)[0];
  return (
    path === sheet ||
    path.startsWith(`${sheet}/`) ||
    path.startsWith('/read/') ||
    path.startsWith('/book/')
  );
}

/** Origins after a forward move from `from` to `to` (back/forward moves never record one). */
export function recordMove(origins: Origins, from: string | null, to: string): Origins {
  const sheet = sheetOf(to);
  if (!sheet || !from || insideWork(from, sheet)) return origins;
  const next = { ...origins };
  delete next[sheet];
  next[sheet] = from;
  // Oldest entries go first: object keys keep insertion order.
  for (const old of Object.keys(next).slice(0, Math.max(0, Object.keys(next).length - MAX_ENTRIES)))
    delete next[old];
  return next;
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
