# Changelog

## [Unreleased]

### Added

- Planning → **Anime seasons**: what is on the air now with the next episode of each, this season and
  the next two, sorted by popularity, date, score or title, for the whole season or the library only.
- Catalog: works can also be sorted from the oldest, the lowest rated, the least known, and by title
  both ways, wherever the catalogs of the kind can give that order.
- Anime sheets list the work's OVAs and specials in their own tabs, after its seasons and outside
  its progress.
- Synopses: a Translate button shows them in the interface language, and the original again.
- Recommendations on a sheet: "Show more" opens the rest, then loads further pages.
- Playback settings now let each user choose original audio, subtitles or dubbing and a
  preferred language per video type and extension section. Source language labels follow
  the interface language.
- Work sheets: a Back button at the top returns to the page the sheet was opened from, even
  after reading chapters in between, at its scroll position; home when the sheet was opened
  directly (shared link, installed app).
- Source pages: a Back button, and the mode, search, filters, loaded pages and scroll position are
  kept when coming back from a work (mode, search and filters also on reload). On phones a compact
  bar (back, Popular/Latest, Filters) follows the results; on desktop the filters stay in view.
- Source browsing on phones: search, Popular/Latest and a Filters button with the number of
  filters in use fit on two rows; the extension's filters open in a sheet. Long filter groups
  (genres…) fold on every screen and show how many are picked.

### Changed

- Release checks use about a quarter of the CPU time, and every read of the library after a change is
  faster on servers with many known releases.
- The browser only downloads the interface language in use instead of all five: about 130 KB less
  (compressed) to load and read on the first visit and after each update.

### Fixed

- Catalog sorted by newest: anime seasons are listed under their own title and date (a new season used
  to show the date of the first one), and works only announced for a year no longer come first around
  New Year.
- OVAs and specials: extensions are asked for the special itself, no longer for the first episode of
  its series, and its sheet no longer lists the series' episodes.
- Jellyfin 12: the connection was refused with a valid API key, because the server now turns off the
  old way of sending it. Bunko sends the key in the standard header, which works on every supported
  version, and still in the old one for Emby.
- Catalog: works no longer move while the page loads. A card keeps its place when a slower catalog
  gives its work another identity (a season replaced by the whole show) or leaves it out, and the
  filter menus are all there from the first frame instead of wrapping later and pushing the grid down.
- Latest episodes: opening the view asked AniList for the whole week again every time and showed
  "no releases" when the answer took over 2.5 seconds or was refused. The schedule is now kept day
  by day (shared with home and planning), days appear as they load, and a refusal says so and is
  tried again without reloading the page. The unused copies also pushed useful data out of the cache.
- Latest releases: a list opened more than half an hour ago is read again on the next visit.
- Kavita covers are no longer replaced unless asked for: **Settings → Kavita → Replace Kavita’s
  covers with Bunko’s**, off by default. A work can still opt out on its own.
- Kavita covers: the cover chosen in Bunko never reached Kavita, which rejects the format it was
  sent in (older versions answered "OK" without storing it). Covers now arrive. One that Kavita
  refuses is retried after a growing wait (5 minutes up to a day) instead of every few minutes
  forever, and a repeated failure no longer rebuilds the library and refreshes every open page.
- Work sheets: Back restores the scroll position in every browser, no longer leaves the work in the
  way of the phone's own back gesture, and is there while a sheet loads or when it cannot open.
- `perf:load` works again with the first-start setup code (`--code`).
- Video streams: proxied HLS segments (`/proxy/hls/segment.*`) are relayed as media bytes
  instead of being read as playlists, so HLS streams from Bunko Stream play again.
- Improve automatic playback when extension streams arrive late, keep long titles within
  their available space and fit reader settings on small screens.

### Security

- Updated `semver` (in the image) and the build tools `vite`, `cross-spawn` and `minimatch`.
- The image picks up Debian's fixed `login`/`passwd` (shadow-utils, CVE-2026-150246).
- Book pages: script removal now repeats until nothing changes and catches closing tags with
  attributes, so a crafted EPUB cannot rebuild a `<script>` from the leftovers. The book CSP
  already blocked scripts; this is defence in depth.
- Provider synopses and news: nested tags are removed completely, and entities are decoded once
  (`&amp;lt;` stays the text `&lt;`).
- The AniList rate limiter matches the exact host instead of a URL prefix, and the inline theme
  script escapes its JSON.
- Jellyfin playback: the server writes its API key into some video playlists (preview thumbnails,
  subtitles), which Bunko passed on to the signed-in browser. The key is now removed from them.

## [1.1.5] - 2026-11-26

### Changed

- Phones: the header scrolls away with the page instead of staying on screen over a dark shade.
  A short fade under the status bar blends the page into it, so content never stops at a hard
  edge there.

### Upgrading

- No schema change. Pull the new image and restart.

## [1.1.4] - 2026-11-26

### Fixed

- Installed app on iPhone: the blur over the top of every screen is gone. It came from the
  deprecated `black-translucent` status bar style, which on iOS 26 and later lays a system blur
  over the top of Home Screen apps (Apple recommends removing it). The status bar is now
  opaque in the page's colour, and the app starts right below it. The video player and the
  readers paint it with their own background while they are open. The workarounds from 1.1.2
  and 1.1.3 (status bar height guess, dark band) are removed.

### Upgrading

- No schema change. Pull the new image and restart. **On iPhone, remove Bunko from the Home
  Screen and add it again**: iOS only reads the status bar style when the app is added.

## [1.1.3] - 2026-11-26

### Fixed

- Installed app on iPhone: iOS laid a frosted edge over the top of the app, under the status bar
  and a little below it, blurring the header and the reader and player titles. An opaque band
  now sits exactly under the status bar, so iOS tints it with the app's colour instead of
  blurring what is below.

### Upgrading

- No schema change. Pull the new image and restart.

## [1.1.2] - 2026-11-26

Installed iPhone apps keep their top controls below the status bar again.

### Fixed

- Installed app on iOS 26.1 and later: iOS covers the status bar with a frosted layer but
  reports no top safe area (WebKit bug 301994), so the header, the reader and player bars sat
  under the status bar, blurred and out of reach. Bunko now uses the status bar height of the
  device in that case.
- Book reader, video player and the download search dialog follow the top safe area (and the
  side ones in landscape) like the rest of the app.

### Upgrading

- No schema change. Pull the new image and restart.

## [1.1.1] - 2026-11-25

The phone menu becomes a bubble like the desktop menus, and the type selector returns to the
bottom bar.

### Changed

- Phone menu (☰): a bubble under the button, like the desktop header menus, instead of a sheet
  from the bottom. Your name and role at the top, one row per entry with its icon, the current
  page highlighted, sign out at the bottom. Lists move back into it.
- The type selector returns to the bottom bar, as its last tab (an icon, lit while its sheet is
  open, with a dot in 18+ mode). The header keeps the logo and its name on every phone.

### Upgrading

- No schema change. Pull the new image and restart.

## [1.1.0] - 2026-11-25

Phones get a navigation bar shaped like the desktop one, installed apps respect the screen's
safe areas, and the public demo shows official artwork.

### Changed

- Phone navigation bar: the desktop pill at the bottom of the screen. Tabs are icons; the
  current page's tab opens into a white pill with its name. Lists join the bar. On phones with
  rounded screens the bar sits as far from the sides as from the bottom, just above the home
  indicator, so its ends follow the screen's corners. It is frosted like the desktop pill.
- The type selector moves from the bottom bar to the header, as on desktop: a pill next to the
  logo that opens the types sheet. The smallest phones keep the logo without its name so the
  pill stays readable.
- Installed app (PWA) header: the artwork of the home hero and of a work now reaches up under
  the status bar instead of leaving a band above it, and the shade behind the header covers
  the whole header row when the page scrolls under it.
- Installed app safe areas: header, sheets and menus respect the notch and the home
  indicator; mobile sheets close cleanly on short viewports (#161).
- Mobile navigation alignment, account deletion asks for confirmation, install icons for iOS
  and Android (#159, #160).

### Added

- Public demo: official posters and metadata from public catalog APIs (AniList, TVMaze, Open
  Library, Wikimedia) and refreshed README screenshots (#157, #158).

### Upgrading

- No schema change. Pull the new image and restart; back up `/data` first as usual.

## [1.0.0] - 2026-11-23

First tagged public release of **Bunko**, bringing unified reading and video discovery, built-in CBZ/EPUB/PDF readers, Jellyfin/Emby/Stash playback with WebGL 2 upscaling, lists/duels/tier lists, hardened self-hosted security defaults, and an isolated serverless public demo.

### Added & hardened for 1.0.0

- **Public demo, reproducible captures & flagship README** (#155): zero-SQLite serverless demo mode (`BUNKO_DEMO_MODE=true` / `NEXT_PUBLIC_BUNKO_DEMO=true`) with 28 fictional original works, custom SVG covers, interactive shelves/ratings/tier lists, 3-page sample chapter reader, Pass 9 intro & Reset chip, 3-layer crawler isolation (`robots.ts`, meta robots, `X-Robots-Tag`), reproducible Playwright screenshot generator (`docs/assets/screenshots/` + `manifest.json`), `1280x640` social preview, and rewritten 10-section README.
- **Self-hosted security & container hardening** (#154): global HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, CSP `frame-ancestors 'self'`), one-time first-start setup code (`/data/setup.code` / `BUNKO_SETUP_CODE`), decoupled `/data/session.key`, opt-in `BUNKO_TRUST_PROXY` & `BUNKO_SECURE_COOKIES` for `Secure` cookies behind TLS proxies, `Sec-Fetch-Site: cross-site` CSRF guard, least-privilege default for new `member` accounts, `requirePermission` enforcement on filtered endpoints, bounded EPUB decompression (20 MiB cap), `scrypt` concurrency semaphore & per-IP login rate limiting, `allowConfiguredHosts: false` default on SSRF guard, streaming byte caps on media/TraDoc proxies, SHA-pinned Trivy container scan in CI, and hardened Node 22 Bookworm runtime stage (0 HIGH / 0 CRITICAL CVEs).

### Upgrading & rollback

- Stop Bunko and back up the entire `/data` volume (`accounts.db`, per-account databases, `settings.key`, `session.key`, `access.token`) together with your media backup before upgrading.
- Tenant databases migrate automatically to schema **v35** on startup.
- To roll back, stop Bunko and restore the pre-upgrade `/data` backup alongside the previous container image digest.

### Included in 1.0.0

- News page (`/news`, `GET /api/news`): per kind, or every kind at once, works just announced
  and coming soon with their trailer (AniList, TMDB when a key is set), new volumes from the
  release sources, and the articles of RSS or Atom feeds the user follows per kind
  (`Settings.newsFeeds`). Trailers play in place.
- Seasons a Jellyfin series holds beyond the catalog's (a side story filed under its own season
  number, a season the catalog has not listed yet) show as extra tabs on the work, by the
  server's season name, played from the server and outside the work's progress
  (`MediaDetail.jellyfinExtras`); the index keeps season names.
- One subtitle menu in the player: the media server's subtitles, the stream playlist's tracks
  and the extensions' files, each with its origin. A media server copy is offered the subtitle
  extensions' subtitles too (`/api/video/streams?only=subtitles`). Everything from extensions
  starts off, playlist tracks included.
- Settings → Extensions lists each video extension's sources from its optional `health.json`
  (state, found / empty / failed lately, last answer), like the reading sources.
- Video wording: a video sheet still loading its episodes never shows reading buttons first;
  status, profile, library and recommendation texts follow the kind (watching words for video,
  neutral ones when both families mix).
- The type menu tries several covers per kind and remembers the last one each kind showed, so
  tiles keep a cover when one fails or no feed is cached; the library's 18+ notice sits beside
  the title instead of pushing the shelves down once it loads.
- Regressions and polish: the library and the catalog's marks work out each work's Jellyfin
  presence once per index change instead of on every request (a 600-anime library took ~0.5 s
  per load since presences span several series; now ~25 ms), the sync and the inbox read the
  index once per pass; going back waits up to 10 s for a slow list before giving up on the
  position; seasons with a name of their own show it on their tab instead of "Season N" (a
  spin-off, a sequel titled apart; numbered titles keep "Season N"); episodes without a catalog
  still show the media server's own episode image, else their season's artwork rather than the
  main work's; the sliding highlight sits centred inside bordered groups (the header menu).
- Remaining gaps of the architecture audit: Jellyfin series and the Stash item are offered in
  Images (cover choice) for video works; the top of the week, lists, profile favorites and source
  pages show the same card marks as every other card; the library header totals what the view
  shows; the home of an extension section is addressed by its section (`/api/home?section=`);
  the extension kind counts its releases in episodes like its catalog and planning; a work can be
  filed under any kind of its family (a light novel taken for a manga, and back); extension
  streams carry `&season=` for works with several seasons (their resume position too). Dev
  dependency update for the minimatch advisory.
- Lists and favorites per extension section: a list can be made for one section of the extension
  kind (schema v35, `lists.section`; `POST/PATCH /api/lists {kind, section}`), shows under that
  section and offers only its works; profile favorites have one tab per section, like the kind
  menu.
- Review fixes after the plug-in refactor: unmarking episodes syncs every Jellyfin series of a
  work; library ownership and "new" use the same season-by-season presence as the sheet;
  `?play=next` waits for the work's progress; playback positions keep their season key when Stash
  plays; the season picker hides in "in order" mode; 18+ can be set on Stash and extension works;
  hidden extension sections never show through "every section"; undeclared sections go with their
  last work; joinable ids and `local:` follow the provider registry (strict ids, 32-bit integers);
  the source list keeps its spinner while extensions still answer; the home hero links to the
  work's own kind; "without sources" sorting only where sources apply.
- Plug-in contract (step 6): `tests/integrations-contract.test.ts` fails when a service misses one
  of the places every service needs (settings page and texts in every language, logo, server
  side, state, owned mark and images for media servers, image route for server providers), and
  `docs/architecture.md` explains how to add a kind, an extension section, a provider or an
  integration through the registries.
- Playback sources and reading progress (plug-in step 5): the player takes the streams of the
  servers holding a work (Stash…) first, beside the extensions' streams instead of in their place
  (a catalog work linked to Stash keeps its extension streams as fallbacks); a work made from Stash
  still keeps its resume position. The chapter and book readers note the work's chosen kind and
  section in "pick up where you left off", so it shows in that view. Reaching the end of a book
  that is one unnumbered file (a novel, an essay) marks it finished.
- Integration links in one table (plug-in step 4): `integration_links` (schema v34: one row per
  work and integration) holds the Jellyfin and Stash links instead of a column each; existing
  links move into it and the work's projection (`jellyfinLink`, `stashLink`) is built from it.
  A link change now refreshes what depends on links (watched counts, unlinked inbox). Work
  settings › Links shows Stash for video works: the group or scene holding the work, linked by
  hand to another, or unlinked (`GET /api/stash/items?q=`).
- Registry, continued: Library › Unlinked and "create a sheet" go through one inventory per
  integration (items no work is linked to, the work an item becomes, how it stays linked), and
  the Settings › Integrations overview is laid out from the registry (a new service shows under
  its category by itself). A sheet made from Kavita now keeps the 18+ choice too.
- Integration registry (plug-in step 3): `src/domain/integrations.ts` (names, categories,
  whether a service holds a work) and `src/lib/integrations.ts` (configured, connection state,
  images, "open in" pages). The status page, the worker's "anything to do" check, the cover job's
  image fetching, the owned mark on cards and the sheet's "Open in…" buttons go through it, so a
  service is one entry instead of a branch in each of those places.
- Provider registry (`src/domain/providers.ts`): every provider's id prefix, key format and
  origin (catalog or server) in one place. API validation of work ids, the sheet loaders, the
  "work of one's own" identity, library-to-catalog association and the local search use it
  instead of copied lists. The image reader's direction is a capability of the kind (`direction`),
  so a work filed under another kind (a manga kept as a manhwa) reads as that kind.
- Jellyfin, season by season: a work whose seasons are separate Jellyfin series (or filed
  elsewhere, such as a sequel kept in a series' specials) is no longer limited to one series.
  Each season of the work is found where it is: its own series as Jellyfin identifies it (the
  AniList plugin's id, the TVDB series and season of the offline id map), a series named like the
  season, or the same season number. Work settings › Links has a Seasons table to place any season
  by hand (another series, its specials, not in Jellyfin: `jellyfinLink.seasons`). Every series a
  work draws on counts as linked (out of Library › Unlinked, not imported again), its episodes
  play from Jellyfin and its watched state syncs; the episode table lists the items of every series.
- Extension sections are kinds of their own everywhere, while staying the extensions' own: their
  names, ids and 18+ flags come only from the extensions (nothing is written in Bunko). Bunko
  remembers what they declared (`extension_sections`, schema v33, in the extension's order) so
  sections exist after a restart or while an extension is unreachable, and works filed under one
  keep it; a section goes once no configured extension declares it and no work uses it.
- Settings › Media types lists each section under Extensions, to turn on or off and reorder like
  Bunko's own kinds (`hiddenSections`, `sectionOrder`; a newly declared section shows). Sections
  turned off leave every view (`inKindScope` scope `hiddenSections`: library, home, planning,
  catalog search).
- Planning has a chip per section; the mixed home has one latest-releases shelf per section.
- Works of one's own and the 18+ modes: creating a work from a server item has an 18+ switch,
  on by default in the 18+ mode and always on for a section its extension declares 18+, so the
  work shows where it was filed (the "18+ only" mode shows only works marked 18+; a work made
  there used to vanish). The library says how many works the "18+ only" mode leaves out.
- Fixes from the architecture audit: Jellyfin playback is noted in "pick up where you left off"
  (only extension streams were), works picked up from Jellyfin or Stash progress open the next
  episode in the player (`?play=next`) instead of the sheet, Stash works count as owned on cards
  and in the library's Owned tab, the planning's "all" keeps only the kinds chosen in the
  settings, and the worker no longer skips an account whose only service is Stash.
- One answer to "does this work belong to this view" (`inKindScope` in the kind registry):
  library, home releases and top, "pick up where you left off" and the quick search all use it.
  Kinds turned off in the settings stay out of every view ("all" included), and an extension's
  section (JAV, Videos…) is a kind of its own everywhere.
- Library: extension sections come from the works themselves too (a work keeps its section),
  so they show before any extension catalog is read or outside the 18+ mode; works of the
  extension kind filed under no section have their own chip. Work settings › Kind lists the
  extension sections for every video work (`PATCH /api/tracked {kindOverride: 'extension',
extensionSection}`).
- "Pick up where you left off" accepts long extension section ids (a played work filed under a
  section was refused). Stash plays through HLS only (the original file and the MP4 conversion
  failed in browsers).
- Library: kinds turned off in the settings no longer show (their chips and their works, "All"
  included), and each section of the extension kind (JAV, Videos…) has its own chip, so works
  filed under an extension section appear under it.
- Stash: scenes play through Stash's HLS when the original file is not one browsers decode (it
  starts in seconds, like Stash's own player; the playlist is sent back through Bunko without the
  API key); the full MP4 conversion is the last resort. Works made from Jellyfin or Stash keep
  their cover: the cover job now fetches those servers' images instead of dropping them.
- Stash: untitled scenes take their file name (as Stash shows them) instead of `#id`; covers
  come from the image addresses Stash gives (scene screenshots, a group's own cover, else the
  screenshot of its first scene); episodes of a work held by Stash play in Bunko's player
  (`/api/stash/streams`: the original file when browsers decode it, Stash's MP4 conversion
  otherwise, both through `/api/stash/stream/<scene>` with seeking).
- Stash integration (Settings › Integrations › Stash: address and API key). Bunko reads the
  server's groups and scenes every 15 minutes (GraphQL; Stash 0.27 groups, older servers'
  movies) and lists the groups and the scenes outside any group that no work is linked to in
  Library › Unlinked. A group becomes a work with its scenes as episodes (in the group's order),
  a scene a film, of any kind including extension sections; or an item is linked to a catalog
  work (`stashLink`). Scenes played in Stash move progress forward; watched marks in Bunko go
  back to Stash (played up to the mark, reset after it). Sheets show "Open in Stash"; images are
  fetched server-side with the key. Schema v32 (`stash_items`, `tracked_media.stash_link`).
- Settings › Integrations: an overview of every service by what it brings (reading, video,
  downloads, translation) with its logo and state, and one page per service underneath (shown
  indented with its logo in the menu, a way back to the overview on each page). Jellyfin and Emby
  have their own pages; the page of the server not connected says which one is (one Jellyfin or
  Emby connection at a time).
- Emby: the Jellyfin connection also takes an Emby server (Jellyfin's parent project, same API).
  Bunko tells which one it is from the server itself (`ProductName`, version 10.x for Jellyfin,
  4.x for Emby) on every status check and sync; interface texts, logos and "Open in" links then
  name and reach the server actually connected (`PublicSettings.videoServer`).
- A work of your own can take a catalog work's facts (work settings › Catalog › _Take its facts_,
  the default off the catalog): synopsis, artwork, genres, score, universe and recommendations
  come from the catalog while its episodes or chapters, watched state and server links stay;
  _Become that work_ keeps the old replacement. A kind equal to the item's own is no longer
  stored as an override. Ciné header: the scrolled shade is a neutral near-black and only its
  opacity and the blur radius animate, which removes the dark blue flash when scrolling.
- Links, down to the episode: a work's settings has one **Links** section. For video works it
  shows the Jellyfin series or film holding the work, then a table matching every episode,
  film or part of the work to a Jellyfin item. The table is prefilled by season, in order or by
  title, and each row can be chosen by hand (`jellyfinLink.episodes`). Rows show automatic,
  by-hand or missing links and the watched state.
- Reading works get the same Links section for Kavita. A table lists each file of the series
  (chapter or volume, with its file name) and what it holds of the work: as Kavita numbers it,
  a range of volumes or chapters chosen by hand (an omnibus holding volumes 4–6), or nothing of
  the work. Owned volumes and chapters, counts and the reader follow (`kavitaMap`, schema v31).
- **Library → Unlinked** (replaces _In Kavita_) lists what Jellyfin and Kavita hold that no work
  is linked to. Each item can be followed as found (Kavita), linked to a catalog work (then
  fine-tuned in its Links), made a work of its own of any kind (extension sections included,
  title and year chosen, watched or read state from the server, kept off automatic catalog
  linking), or ignored. Integration logos name each service.

## 1.0.0 — 2026-11-19

- V1 polish, deduplication, player, work linking and security hardening:
  - Catalog & UI: moved the Planning shortcut beside the Genre filters in Releases view (fixing mobile toolbar wrapping), extended the Ciné scrolled header blur fade slightly below the buttons, renamed the mobile menu link to "Téléchargements" (`nav.downloads`), fixed Planning default universe fallback (`novel`/`book` → `all`) and QuickSearch extension universe + `?q=` reload preservation.
  - Work grouping & kind overrides: linked films (such as _The Garden of Sinners_) now always display on film sheets and in episodic season switchers when overridden to `anime`/`series`; `POST /api/works/links` awaits the offline anime ID map, supports all catalog providers, and preserves `kindOverride` across franchise normalization, Jellyfin sync, detail refreshes, and catalog relinking.
  - Video player: disabled Bunko's external subtitle overlay by default on extension streams (avoiding double subtitles while keeping one-click CC selection), prioritized maximum quality by default (`4K` → `1440p` → `1080p` → `720p`, 25 s startup budget), added an interactive "Switch to lower quality" button right on the loading spinner, and fixed saved resume positions for extension catalog videos.
  - Cross-provider deduplication: eliminated duplicate tracked TV/movie search hits, deduplicated `animation` (AniList + TMDB), detected non-Japanese anime/donghua/aeni via `anime-ids`, matched Western/Japanese/bibliographic author names and explicit edition qualifiers (`(Deluxe Edition)`, `(Light Novel)`, `: A Novel`) without merging spin-offs or sequels, allowed ±1-year release drift, deduplicated same-day multi-ISBN book editions and TMDB multi-episode drops in Planning, and prevented cross-page duplicates in infinite scroll.
  - Security & i18n audit: enforced `adult`, `services` (including Radarr/qBittorrent/Sonarr folders), and `downloads` (`POST /api/downloads/control`, `GET /api/arr/releases`) permissions consistently, bounded `gunzipSync` decompression on subtitle relays, prevented wrong-password 401s from signing out the UI, seeded `TMDB_API_KEY` into `catalog_settings`, handled 0-byte books and malformed redirects safely, and added all 26 missing `error.*` translations across all 5 languages.

- Faster covers, zero-shift progressive loading and mobile title fit:
  - External covers (AniList, TMDB `w342`, MangaDex…) render directly as native `<img>` so browser
    memory cache paints them on frame 1; same-origin `/api/...` covers still throttle cold transfers
    but switch to direct cached `<img>` once seen once (no repeated Blob copies or blank flashes).
  - Stale complete catalog pages (`discoverAll`) now serve immediately with `pending: false` (30 min
    fresh window) while rebuilding atomically in the background; on cold loads, late providers append
    uniformly underneath already-displayed cards instead of re-shuffling the grid under your finger
    (Catalog, Releases, Search and Home). Client cache also persists single-kind Home, Lists and
    Planning.
  - Long single-word page titles (e.g. "Téléchargements", "Herunterladen") and hero titles scale to
    fit phone widths without horizontal overflow, backed by `overflow-x: clip`.
  - Windowed progressive library grid: large libraries mount the first 60 works immediately and
    extend smoothly on scroll without losing full selection or counters.
  - Activity center, notifications and worker CPU overhaul: heavy periodic maintenance runs
    sequentially per account (eliminating 5-way CPU/SQLite spikes) and skips redundant second cover
    passes when nothing changed; manual Covers runs reset the 5-minute cooldown immediately;
    `libraryActivity()` avoids duplicate queries and reports live progress + a recent event log for
    all jobs (including Covers, Catalog linking and Release calendar). The Activity menu is rebuilt
    into three clear tabs (Now, Tasks in 4 plain-language groups with visible descriptions and
    always-accessible Run buttons, and Log uniting server job results with app toast notifications).

- Ciné is now the default look of Bunko; the original Bunko look remains available in Settings →
  Appearance. Home hero: swipe on touch screens or click-and-drag with the mouse (plus arrow keys)
  to move between featured works, and click the title, details or synopsis to open the work's
  sheet. Fixed Ciné mobile delays after opening the type or activity menus: the type menu no longer
  fires parallel `/api/discover` requests for every empty kind on open (reusing library and cached
  home/catalog covers and deferring cover mounting until the sheet has painted), closed Ciné header
  panels unmount cleanly so background job polling stops, hover-only poster chips and mobile blurs
  (ambient image filter, card badges, hero pills) stay off on phones, and `SlidingHighlight` no
  longer observes itself during transitions.

- Faster on phones, in both looks. Number, date and relative-time formatters are built once per
  locale and options instead of for every card (they were the hottest function when a page
  opened). The planning builds only the day shown on phones instead of the whole week (the worst
  frozen frame on a slowed phone went from about 0.6 s to 0.17 s). Ciné: the page background is
  blurred at a tenth of its size then scaled up (same look, far less drawing), and on phones
  menus, sheets, overlays and the tab bar no longer blur what is behind them. The 18+ switch of
  the type menu takes its own line on phones instead of overflowing sideways.

- Ciné polish: each kind in the type menu shows the library work that stands for it (a favorite,
  else the best rated, else the last read or watched), or the kind's most popular catalog work
  when nothing of it is followed; "Everything" shows those covers. Phones get the same type menu.
  The search results open under the navigation at its full width, opaque, in the menus' style.
  Settings fields are quiet glass wells and check boxes are switches. Phone sheets (menu, types)
  slide up and back down, their overlay fading along.

- Ciné menus and player, from validated mock-ups. The header's type menu and activity menu share
  one panel that slides and reshapes from one to the other (content fades in, a caret follows the
  button); the type menu shows each kind as a tile with a cover and the count of followed works,
  tabs for reading/video and the 18+ switch; the activity menu has a status line, "Now" (running
  tasks with progress rings, then what runs next) and "Scheduled" (every background job by service,
  "Run" on hover; release checks are one job among them). The highlight of the navigation and of
  every group of choices (kinds, views, tabs, seasons) slides from one choice to the next. Once
  scrolled, the header's blur fades out downwards instead of ending in a bar. Player (both looks):
  a searching screen with the work's artwork and the extensions being asked, sources in a side
  panel (a bottom sheet on phones) with quick filters, grouped by version, the advised one marked
  and failed ones faded; a thicker timeline with what is loaded and the time under the pointer;
  back/play/forward in the middle; subtitles on/off in one click; the next episode's label; the
  source in use at the top; settings as a short list that opens each choice in place; an error
  screen with its reason and a way back to the work.

- Two looks only: Bunko (default) and Ciné; Aurore and Édition are retired (a device that used
  them goes back to Bunko). Ciné reworked: a centred header (brand and type on the left, the
  navigation in a floating pill, tools grouped on the right, everything the same height); search
  opens inside the navigation with a back button (Ctrl+K too); a new type menu with an icon per
  kind; a richer cinema background; hero titles sized to break between words, never cut; resume
  cards as covers (books have no episode stills); white highlights and yellow ratings; library
  titles under the posters again (no badge overlap); planning with the works' covers; profile with
  more room and "see all" for what is in progress (same height, then it scrolls); the work sheet
  keeps Bunko's own structure. The catalog keeps its views on the right (with Planning beside the
  releases) and the filters on the left. The activity menu is restructured and now holds the
  release checks (last/next check, automatic fetching, "check now") that were on the library's
  "New" tab; two redundant library sentences are gone. No more vertical scroll inside the top 10.

- Themes now change the layout too, not only the look, with every feature kept. Ciné: full-height
  artwork hero with a poster headline, a play button and a grouped glass pill, search inside the
  floating navigation, landscape resume cards, outlined top-10 numerals, year and score on hover,
  library titles on the posters, episode stills with large numbers, a week of banner cards, fanned
  lists, a member card on the profile. Aurore: a rounded artwork card for the home and the sheet,
  glass toolbars and panels, numbered chips on the top 10, the planning as a day picker and a
  timeline. Édition: the home and the sheet as a front page (headline, synopsis and printed plate),
  the library as a table of contents, episodes as numbered lines, the planning as columns of
  rules, numbered lists. `/api/continue` items carry the work's `bannerUrl`.

- Themes (Settings → Appearance, per device like the language): Bunko (unchanged, default), Ciné
  (night streaming, condensed poster titles, floating pill navigation; Glacier, Ember, Jade),
  Aurore (frosted glass over the current artwork's colours; Amber, Ocean, Rose) and Édition
  (paper and ink, serif titles, square covers; Cream, Chalk, Linen). A theme only changes tokens,
  type and shapes (`src/app/themes.css`): every page, dialog, menu and control is the same in all
  of them. The video player and the readers keep the default dark look. The choice applies
  before the first paint. Raw colours left in components became tokens (`panel`, `panel-hi`,
  `star`, `idle`, `on-bright`).

- Lists follow the type and the 18+ mode: a list shows under every kind its works have (a list
  made for one kind under that kind only, an empty list everywhere); works hidden by the 18+ mode
  leave the lists (and a list holding only those leaves too), keeping their places for when they
  come back. The profile's favorites and rankings open on the type on screen. Changing the type
  now updates pages that kept a kind in their address (library, catalog, planning): that kind and
  its filters are dropped.

- Back and forward put the page where it was from its first frame (the page keeps its height
  while its lists load, and the move is known before the router renders: Navigation API, else a
  capturing popstate), instead of showing the top first. "See all" in a ranking keeps the height
  of the top 10 and scrolls inside it. Titles under posters hold one line with an ellipsis (full
  title on hover), so cards and progress bars line up. On phones the list toolbars fit one line
  (short labels, icons).

- Lists, round three: a tier list's rows are its own (schema v30, `list_tiers`): add, rename,
  recolor, move and remove them in "Edit the tiers" (works of a removed row go back to "to
  place"). In an edit mode the whole row of a work is grabbed (fields stay editable with a click).
  Rankings on the profile take one full-width column; favorites' buttons share the heading line;
  a list's count and kind sit beside its title. Fixed: the favorites could not switch to the grid
  ("some values are invalid"); dropdowns inside dialogs did not react to the pointer. Dialogs,
  menus, edit bars and rows ease in; rankings are computed once per change.

- Lists, round two: tier lists are their own kind (Lists page, "Tier lists" tab): rows S to D
  and a "to place" area, posters dragged between rows, started from the library (rated works or
  all of a kind) and placed by your ratings if you like. Rankings and lists move works only in an
  edit mode; in a ranking's edit mode equal scores are grouped, each group dragged or settled by
  duels. Drag and drop now uses dnd-kit (smooth with a mouse, a press-and-drag on touch, the
  keyboard). A list page links back to all lists; "Add works" no longer squeezes its search field;
  dialog buttons have the same size; Lists comes last in the menu and appears in the phone menu.

- Lists: named lists of works, ranked (numbered) or not, shown as a list, a grid or tiers S–D, with
  a short note per work. A work's page has a "Lists" button (tick the lists that hold it, or create
  one); the library selection adds many at once; `/lists` and the profile show them. In a ranked
  list a work is placed by dragging its handle, by typing its place, or by duels ("which one do you
  prefer?", a binary insertion: about 7 questions for 100 works). Likes become the Favorites list:
  same heart, now in an order of your own, the first five of each kind on the profile. Rankings by
  rating stay; equal scores are settled by dragging them among themselves or by duels (the
  "Reorder" mode is gone). Hand-made rankings are migrated into ranked lists. On the profile, long
  sections ("Pick up", the full ranking, lists) scroll inside themselves.

- Fix: with Next.js 16.4.6, large API answers (the library list first) reached the browser
  compressed twice and could not be read. Next now drops a route's own `Content-Encoding` and
  compresses the answer itself, so Bunko no longer gzips JSON on its own (the server still sends
  it compressed, once).

- Maintenance: Next.js 16.4.6 (moderate cache advisories GHSA-mfr8-8qww-v76h and
  GHSA-vc7v-qv4w-wrv8 in 16.4.3); the Jellyfin stream relay answers with `nosniff` and a
  sandboxing CSP like the other relays; a stray empty cookie file left at the repository root is
  removed; the timing-heavy library-scale and login-limit tests get a 30 s budget so a busy machine
  does not fail them.

- Extension catalogs are generic: Bunko has one "Extensions" kind, and each video extension
  declares the sections its works form (`category`, `categoryName` on its `extvideo` catalogs)
  and whether it is adult (`behaviorHints.adult`). Each section is one entry of the kind menu and
  the catalog, under the extension's own name; adult sections need the full 18+ mode, the others
  show outside it. A category naming one of Bunko's kinds (`anime`) joins that kind. The two
  built-in extension kinds are gone (choices saved for them are dropped).

- Extension catalogs: their works only show in the full 18+ mode, everywhere. Once the account
  leaves it, "Pick up where you left off", the library and the other lists drop them too (they
  stayed in "Pick up" with 18+ shown next to everything else). A sheet keeps the poster, wide
  picture and kind its catalog card showed when the extension's own sheet lacks them, and still
  opens when that sheet does not answer.
- Cards no longer stretch while a cover loads or fails: an empty image used to lay its long
  title out as text, which made "Pick up where you left off" (and its whole row) very tall.

- Episodes: a sheet lists an episode as soon as it airs (the "latest episodes" shelf and the sheet
  now agree), and its work and seasons are reloaded from AniList right after each airing instead
  of after 12 to 24 hours. One season AniList no longer answers for no longer keeps a whole work
  from refreshing. A refresh button next to the episodes loads them again on demand.
- Picture enhancement in the player, computed by the viewer's browser on its GPU (no server
  load): Anime4K (S, M, VL; sharp, soft or denoise style) for anime, AMD FSR 1 for series and
  films, light sharpening everywhere. The automatic mode picks what the device keeps up with for
  each video, steps down when frames come late and learns from playback; the player's menu (or
  `E`) changes it for one video. Settings › Playback: mode, levels, a device test with the cost of
  each level and what "Auto" picks on this screen, and a before/after comparison on a test
  picture or a local image or video. Subtitles stay visible over the enhanced picture.
- "Pick up where you left off" lists everything started in Bunko's reader or player, followed or
  not, any kind (home and profile follow the universe on screen and the content preference),
  with where it stopped (chapter or episode, % inside it). Resuming reopens the chapter, or the
  sheet with the player on that episode (`?play=`). A watched episode moves the card on to the
  next one; the last one leaves the row; a card can be removed by hand. Followed works whose
  progress comes from Kavita, Jellyfin or Suwayomi are still listed.
- Player: the position is also saved when the player is closed before its 15-second save.
- Catalog: the filter row (genres, keywords, status, year, score) now shows for series and films
  once TMDB is set up; the page hid it for those kinds.
- Content preference, "alone" view: series and films (TMDB, rated 18 in France), novels and books
  (Open Library subjects), web novels (MangaUpdates genre) now have results, and airing anime of
  that kind appear in the latest episodes; Hardcover and comics have no such rating and stay out.
- Catalog filters for series and films (TMDB): genres, status, year, minimum score and keywords as
  tags (searched as you type).
- Tags come in clear groups (audience, fantasy, action, romance, setting, characters, format…).
  Mature genres and tags are only offered when allowed in the settings, apart from the others;
  the kinds menu can then switch the interface to that content alone.
- Streaming extensions get 25 s to list an episode's streams (was 8 s): aggregating extensions
  that ask many sources answer in 10–20 s and were dropped. A slow answer no longer puts the
  extension to rest, and a failed or empty lookup is not kept: reopening the episode asks again.
- Player quality for HLS streams: hls.js plays them in Chrome too (recent Chrome claimed native
  HLS, started on the smallest variant and offered no choice; Safari and iPhone keep their native
  player), starts at the quality the connection allows instead of the playlist's first variant,
  and the settings menu offers Auto / each variant. The menu also shows the resolution actually
  decoded, to tell a real 1080p from a label.
- Sonarr interactive search, like Sonarr's own buttons: a whole season or one episode (episode
  list with absolute numbers and what is already on disk). Anime batches ("01-12") count as season
  packs, so they show with "full seasons only".
- Extension health: the source list read from `health.json` is bounded (200 sources, short names).
- qBittorrent ≥ 5.2: an API key (`qbt_…`, Preferences → WebUI → API Key) can replace the login.
- Interactive searches wait up to 10 minutes (the browser gave up after 30 s) and show the time
  elapsed; closing the window stops them.
- A season search from a work's sheet shows full-season releases; single episodes on demand.
- Prowlarr: all categories by default (a category menu narrows it); TV searches include the anime
  category, which many anime indexers use alone.
- The Sonarr/Radarr and Prowlarr tabs keep their own results when switching between them.
- Downloads of series, anime and films are chosen by hand, never searched automatically: the
  Download button (or "Complete (n/m)" when part of it is on disk) opens an interactive search.
  The Sonarr/Radarr tab lists their releases for a season or the film (quality, languages, full
  season or episodes, size, seeders, indexer, age, and why Sonarr/Radarr would not pick it
  themselves); the Prowlarr tab searches the indexers by name, with the work's names suggested,
  for releases Sonarr/Radarr miss. Each release is sent with one click; the window stays open.
  Works are added to Sonarr/Radarr unmonitored and without any search.
- Downloads page: a "Series & films" section follows what was sent (Sonarr/Radarr queues and
  qBittorrent: progress, speed, time left, failures).
- Settings: Prowlarr and qBittorrent (read-only use of the torrent list) next to Sonarr/Radarr.
- Reading works: "Download the series" when nothing is owned yet, "Complete the series" once part
  of it is.
- Downloads for series, anime and films through Sonarr and Radarr (Settings → Sonarr & Radarr):
  a work's sheet gets a Download button that adds it with the chosen quality profile and folder
  (anime as Sonarr's anime type, in their own folder if set) and starts the search; the sheet then
  shows "waiting for a release", "complete (3/24)", the download's progress from the queue (as the
  download client, e.g. qBittorrent, reports it) or "downloaded". Anime are found through the
  offline id map (TVDB, TMDB for anime films), series through TMDB's TVDB id.
  `GET/POST /api/arr/request`, `GET /api/arr/options`; `RADARR_URL` / `RADARR_API_KEY` seed the
  first account like the other services.
- Player: subtitles sit a little above the bottom edge.
- "If you liked" posters no longer lose their top when they lift on hover.
- Same side margins on every page: the page keeps the scrollbar's room (`scrollbar-gutter`), so
  content no longer shifts between short and long pages; the header and the home hero are placed
  from the page width instead of `100vw` (they sat half a scrollbar off the content); a work's
  settings page uses the common width.
- Library toolbar on phones: selection (icon only), status and sort stay on one row, scrolling
  sideways if needed.
- Library selection mode: select works one by one or all shown ones (filters apply), then mark them
  read/watched, change their status, add or remove favorites, or remove them from the library.
  Removing, finishing and status changes ask for confirmation; removed works are not brought back
  by Kavita or Jellyfin imports. `POST /api/tracked/bulk`.
- TraDoc: a book Bunko can list but not read (library permissions) is now reported as such
  (`FILE_UNREADABLE`) instead of "TraDoc unreachable"; failed TraDoc requests log their underlying
  reason (`[bunko] tradoc request failed: ECONNREFUSED`…).
- TraDoc translations get their own worker lane: an upload no longer waits behind the Kavita
  index or a long release check, and running jobs are followed while the rest of the cycle works.
  A retried failure (TraDoc unreachable or too slow) is now shown on the job instead of an
  endless "waiting to be sent", logged as `[bunko] translation <id> <state>: <code>`, and waits
  its retry delay; "Run now" in the activity panel retries at once.
- Home and profile subtitles follow the universe: reading or watching words for "Pick up where
  you left off" and the weekly top, "episode by episode" or "newest first" for episodes and films.
  The catalog's release view says "Latest releases" in a mixed universe with video.
- The "In library" badge keeps only its check mark on narrow posters (phones, dense grids).
- The kinds menu: the "Everything" tile is the size of its content again.
- The activity panel scrolls inside itself on phones and stays above the tab bar.
- Planning on phones: the current day's ring is no longer cut at the top and bottom.
- Signing in reloads the page, so nothing a previous account loaded in this tab stays in memory.
- Extension streams resume where they stopped, on any device of the account (saved every 15 s,
  on pause and on close; forgotten once 90 % is watched). Jellyfin keeps its own place.
- Full screen on iPhone: the video's own full screen (iOS has none for page elements), the
  prefixed one on older Safari; phones turn to landscape where the browser allows it.
- The kinds menu highlights the whole "Everything" tile; the "Film" pill on release cards is only
  shown in mixed views, not in a films-only universe.
- Streaming extensions that know titles by TMDB id are asked with `tmdb:` ids: series and films
  (also when Bunko has no IMDb id for them) and anime, with the TMDB season from the anime map
  (asked before IMDb, whose season is TVDB's; no guess when the map has none).
- Streams on a service allowed on the local network (`BUNKO_VIDEO_ALLOWED_HOSTS`) start through
  the relay directly instead of a failed browser attempt first.
- Version labels are read line by line: "VO" followed by a count of French subtitle files is no
  longer taken for VOSTFR, nor a VF stream with the same mention.
- Streaming security: every address a streaming extension chooses (manifests, stream and subtitle
  lists, relayed streams, HLS playlists, segments, keys, subtitle files) goes through one guarded
  client. Private, loopback, link-local/metadata, CGNAT, multicast and reserved destinations are
  refused (IPv4, IPv6, IPv4-in-IPv6, odd spellings), checked at connection time against the DNS
  answer actually used (no rebinding) and again on every redirect, which also drops credentials
  when leaving the origin. Timeouts, size caps and per-account/server relay limits. Self-hosted
  extensions on the LAN are allowed by the administrator only (`BUNKO_VIDEO_ALLOWED_HOSTS`).
- Relayed bytes are served as opaque media with `nosniff` and a sandbox CSP (a hostile source
  could previously get an HTML page served from Bunko's origin). Native HLS players asking for a
  byte range of a playlist now get it rewritten (relayed HLS failed in Chromium).
- Streaming: a stream without a picture after 20 s counts as failed and the next one is tried; the
  final message says why (unreachable, unsupported, timeout). Versions VOSTFR / VF / MULTI / VO /
  other language / unknown, presented as read from the names; VO streams with subtitles in the
  interface language rank right after the preferred versions and start with them on; other
  languages start by themselves only if allowed (new setting). A failing extension rests (30 s up
  to 10 min); episode lookups are reused for 10 minutes; the next episode's sources are looked up
  at 90 %. Playback timings in the server log (`source_discovery_ms`, `time_to_first_frame_ms`,
  `stream_fallback_count`, `stream_error_type`). See docs/video-streaming.md.

- Streaming extensions (Stremio addons) play like a library: the best stream starts by itself
  and the next one is tried when the browser cannot play it. Streams are ranked by version in
  the interface language — subtitled original first, or dubbed first (Settings → Extensions →
  Streaming) — then by what browsers decode (1080p before 4K/HEVC). Labels show VOSTFR / VF /
  MULTI (or SUB / DUB in English) and the quality; torrent streams are folded away (they need a
  debrid service configured in the addon, which then returns direct links).
- Streams play through Bunko when the browser cannot load them itself: request headers asked
  by the addon, plain HTTP on an HTTPS page, HLS without CORS. Relay links are sealed per
  account and expire; HLS playlists are rewritten so every segment, key and rendition follows.
- Subtitle extensions: addons offering subtitles are asked for each episode, and subtitles that
  come with a stream are kept. SRT and ASS/SSA (gzipped or Latin-1 too) are converted to WebVTT;
  a stream in another language turns on subtitles in the interface language by default.
- Addon addresses often hold account keys: they are stored encrypted and never sent to the
  browser (the list shows the host and the addon's name). `stremio://` install links are
  accepted; an address that does not answer with a manifest is refused instead of stored.

- Extensions page by provider: Reading (Suwayomi extensions, for manga, manhwa, manhua and comics)
  and Streaming (Stremio addons, for anime, series and films), each saying which kinds it serves.
  The universe on screen opens its provider; the page no longer disappears in a video universe.
  Settings → Extensions summarises both providers (the "Video & streaming" section moved there).

- Background tasks named after what they do and grouped by the service they work with
  (Suwayomi, Kavita, Jellyfin, Catalogs, TraDoc, Bunko), with a description of each. "Anime
  works" only grouped anime seasons while linking imported works to the catalog was hidden in
  the Jellyfin sync: both are now one "Catalog linking" job for series, films and anime.
- Desktop kind menu opens on click like any menu, with "Everything" as its own column beside
  the reading and video kinds.
- The mixed home's Top 10 is the "Everything" mix: every enabled kind, in priority order
  (it was AniList manga only).

- Release check and cover pass (NAS profile: 95 % of their CPU): reading one work after a write
  scanned every stored release (up to 30,000 rows) and rebuilt the work each time it was read.
  Releases are now found by indexed identity and a work read since the last write is reused:
  48 ms → 0.4 ms per work on a 3,000-work library with 20,000 releases (scale test guard).
- Translations: an install interrupted after the file was written resumes safely — the backup
  of the original is made once and never from the translated file, and a separate copy is
  rewritten instead of duplicated. A book TraDoc reports finished as soon as it is sent is
  installed (it was marked completed without its file).
- TraDoc address: the service address (http://nas:2507) works as well as …/api/v1; an address
  that answers with a web page and a refused request (no model) get clear messages. Books are
  sent from disk instead of being read whole into memory.
- Jellyfin: a user name that does not exist is an error instead of silently reading another
  account (an empty name still uses an administrator).
- TMDB series releases: shows are looked up four at a time within an 8 s budget, followed shows
  first, instead of one after another.
- Catalog tracking flags: the library is listed and indexed once per response (it was twice).

- Kind priority: Settings → Media types lists every kind in order, with arrows to move one up or
  down and a box to show it. The order sets the universe switcher, the kind menus of the
  catalog, planning and library, the home shelves and the mix in "Everything".
- Balanced "Everything" catalog: one lane per enabled kind (AniList reading kinds, anime with
  their films in the same request, TMDB series and films, web novels, novels, books, comics),
  dealt kind by kind in priority order; kinds turned off are left out. It used to hold AniList
  manga only next to four text and comic lanes.
- The mixed home shows the week's series episodes and film releases when series or films are
  enabled and TMDB is set up.

- Background tasks in the activity panel: every job of the account (release check, catalog
  releases, source matching, Kavita scan, Jellyfin sync, anime catalog matching, covers,
  translations) with its last run, failures, waiting work and next run, and a button to run it
  now. Jobs appear only when they apply (service connected, kind enabled). One registry
  (`src/lib/background-jobs.ts`) defines them; `GET/POST /api/jobs` serves it.

- Settings: turning a media kind off no longer fails with "invalid values" (the list of kinds was
  capped at 9 since kinds were added; the cap now follows the kind registry, and a test enables
  every kind at once).
- Settings grouped by what they are about: You (account, media types), Administration, Services
  (Suwayomi, Kavita, Jellyfin, Translation — each with its connection and its options together)
  and Content (catalogs, streaming). Earlier links keep working. The static "Modules" cards are
  gone; each service shows its state in the list.
- Phone menu: a bottom sheet with the account, grouped rows with icons and sign-out apart.

- Live streams (activity, imports) no longer crash the process when the browser leaves between
  two writes (`Invalid state: Controller is already closed`).
- AniList priority: background jobs keep to one request every 2.5 s and stop when 30 requests
  remain in the window, so imports and release checks can no longer make the catalog
  unavailable.

- Hotspots found on a real NAS through the job telemetry:
  - **Release check (update-check)**: download history read once per check instead of once per
    work; seen/imported chapters and Kavita numbers looked up in sets instead of scanned for every
    chapter; unchanged observed chapters and release counts are no longer rewritten (each rewrite
    fired the version triggers and invalidated every view).
  - **Covers**: an already stored cover with nothing to send to Kavita only checks that its file
    exists, without reading the image; repeated failures back off (5 minutes doubling up to a
    day) whatever the candidates.
  - **Jellyfin**: between syncs, import runs only while series remain; catalog upgrades run once
    per sync; matching tries the work's own AniList id before decoding its seasons; watched
    progress is reapplied only when the index or the library changed.
- Automatic profiling: when the process stays at 80 % CPU or more, Bunko samples itself for 15 s
  (at most every 30 minutes) and logs the hottest compiled positions (`[bunko] profile …`).
  `scripts/perf/map-profile.mjs` maps them to source files from the same build.
  `BUNKO_PROFILE=off` disables it.

- Release ingestion no longer rebuilds the release → work resolver (decoding the whole library
  and catalog cache) for every resolved series. The resolver is reused while identities and the
  catalog cache are unchanged: a full ingestion with 5,000 works went from 25.5 s to 1.9 s of
  CPU, with no window above 50 %.
- Background work telemetry: each worker lane, release ingestion and request is measured.
  `GET /api/admin/jobs` (administrators) lists CPU and duration per job. Logs show
  `[bunko] job …` for runs above 2 s of CPU and `[bunko] busy: N% CPU over 10 s; running: …`
  when the process is busy, naming what runs. Aggregates only, no titles or settings.

- Kind registry (`src/domain/kinds.ts`): one description of every kind of work (family,
  formats, search type, catalog and release sources, unit, reading sources, dated releases).
  Lists, menus, validation, classification, worker lanes and pages derive from it. A coverage
  test fails when a kind lacks texts, a format belongs to zero or two kinds, or a kind is not
  accepted everywhere. Server and browser share one classification rule.
- Scalability: idle CPU with 5,000 works went from 59–117 % of a core to 0.3 %. Causes and fixes:
  - the 18+/identity graph has its own version domain and is skipped without manual 18+
    decisions;
  - reading or adding one work uses point queries;
  - the Jellyfin index is decoded once per sync with lookup maps;
  - identity queries use the index;
  - covers with nothing to fetch back off up to a day;
  - unchanged cover results are not rewritten;
  - source matching only runs with Suwayomi configured.

  Adding a work is constant time (about 20 ms instead of 160 ms and growing). New
  `tests/scale.test.ts`, `npm run perf:load` with budgets, and `docs/performance.md`.

- Film sheets: "Mark as watched" instead of "Episode 1 watched", no episode progress or counts,
  a compact watch card (no empty frame without a still, no stray checkbox).
- TMDB sheets show directors (films) or creators (series), the main cast and the English
  synopsis when none exists in the interface language.
- Works imported from Jellyfin before they could be identified (no TMDB key yet, id map not
  loaded) become their catalog work automatically: same entry, progress and Jellyfin link kept.
- Work settings search: a video work searches anime, TMDB series and films whatever the kind on
  screen, video results first, every other kind below.
- Series, films and animated films homes show their latest releases.

- Subtitles no longer show twice: Jellyfin is always asked not to burn subtitles (except image
  subtitles chosen in the player) and the text track is drawn once by the browser.
- Jellyfin libraries can be "Animated films" (detected for a films library named Animation /
  Anime), indexed, imported and matched like films.
- A video work linked to a sheet of another video kind keeps its kind (e.g. Arcane kept as anime
  but linked to the TMDB series); work validation accepts series, films, animated films and
  TMDB. TMDB sheets are catalog sheets (no "not in the catalog" banner, which is also aligned).
- Films (live action or animated) show one large "Watch" card with the film's banner, runtime
  and a watched tick, instead of an episode grid.
- Series and films get latest releases and planning: followed series episode by episode, shows
  on the air, and the week's film releases (live action and animated apart), in the catalog
  ("Latest episodes" / "Latest releases"), on their homes and in the planning.

- Player: playback was reopened (new Jellyfin session and transcode) every time the page
  refreshed in the background; it now opens once per episode and stream choice (verified against
  a real Jellyfin: 1 playback request instead of 5 in 25 s).
- Animated films are their own kind: anime films (AniList) and western animated films (TMDB),
  interleaved; the anime kind keeps series and OVAs, the films kind keeps live action.
- Kind lists saved before series, films and animated films existed now include them; Jellyfin
  series and films libraries are imported into the library (TMDB works by TMDB id when the key is
  set, otherwise the Jellyfin item), and the import progress counts them.
- Opening a later season shows a skeleton and moves to the whole work at once (manual links and
  the offline id map are used before any AniList request). Joining works refreshes both sheets
  immediately, so the joined part appears next to the seasons.
- Episodes without their own still use the work's banner with the episode number. The activity
  spinner sits at the bell's top-left corner.

- Series and films (TMDB): two new universes with catalog (trending, popular, best rated,
  newest), search (series and films also appear in the everything search, e.g. western
  animation), sheets with seasons and episodes (or one part for a film), film sagas, and the home
  of each universe. Japanese animation stays on AniList. TMDB key is a shared catalog credential
  (Settings → Catalogs, or TMDB_API_KEY). Series and films play from Jellyfin (series and films
  libraries, matched by TMDB id) or video extensions (IMDb id, season, episode).
- Work links: join another anime into a work by hand (e.g. a sequel series AniList keeps apart, a
  film series): it becomes a named part of the sheet, the library merges it and lists stop
  showing it separately. Anime season grouping also uses TMDB ids from the offline map.
- Jellyfin playback fixed for transcoded episodes (dashed item ids in Jellyfin's transcoding
  URLs were rejected by the proxy), retries as a transcode when the browser cannot play the
  original file, Jellyfin's subtitle preferences apply, VOSTFR by default (subtitles in the
  interface language when the audio is another language), subtitles sit above the controls.
  Verified against a real Jellyfin 10.10 (H.264 direct play; HEVC 10-bit + FLAC + ASS transcode).
- Episodes are a grid of cards (still, number, state, watched tick, play on hover) scrolling
  inside the panel. "Same universe" rows get scroll arrows. Top 10 titles align under their
  covers and show anime works. Library sorts by release/air date by default. Planning lists
  far more airing anime (up to 400 schedules a week). Home anime releases lead to the catalog's
  latest episodes. The activity spinner is centred on the bell.

- Activity center: the header bell is the one place for background work — downloads, source
  search, release checks, Jellyfin import, translations, Kavita reading, source scans on the page —
  each with its progress (percent and done/total), plus page loads and partial results. A small
  spinner sits on the bell while anything runs; the panel fits phones and closes on outside
  click. The header pill, the library activity line and inline loading notices are gone.
- Jellyfin playback works like jellyfin-web: the browser's device profile and an explicit
  bitrate go to PlaybackInfo; Jellyfin answers direct play (original file, seekable through the
  proxy) or its own transcoding URL. Quality presets follow jellyfin-web (max by default);
  audio, burned subtitles and quality reopen from the current position; text subtitles switch
  in place.
- AniList: one shared rate limiter (429 / Retry-After / X-RateLimit headers, spacing when few
  requests remain; requests that would wait too long fail fast to cached data), batched season
  loads shared between concurrent requests, stable airing cache windows, anime hero banners
  looked up as anime, and anime views no longer start reading-release ingestion. Background
  release checks and anime work run only for enabled kinds.
- Anime seasons are grouped in the catalog, search and work settings; the work's own seasons no
  longer appear in its relations or recommendations. Catalog search uses the media type of the
  universe on screen. The anime catalog gets a "Latest episodes" view (week by week).
- Work settings: catalog results show the work's kind (and the selected universe) first, then
  other kinds; anime texts speak of Jellyfin, and an anime can leave the catalog for its
  Jellyfin series.
- Library sorts: release/air date, rating, popularity and most left to read/watch.

- Jellyfin works on its own worker lane: an account with only Jellyfin is no longer skipped by the
  worker, the index and import no longer wait behind release checks, an unfinished import
  continues every minute, and saving Jellyfin settings starts it at once. Series identified by
  their ids are imported straight from the batched AniList load (no per-work request).
- Library: the header shows the works of the selected kind next to the total, and each kind chip
  shows its count.

- Video player: every aired episode has a play button, and "Watch S2 · Ep. 5" resumes where the
  work stopped. Jellyfin episodes play inside Bunko through a server proxy (the API key stays on
  the server) with Jellyfin's audio tracks, subtitles (text as WebVTT, image ones burned in) and
  quality ceilings; the position is saved in Jellyfin for resume and past 90 % the episode is
  marked played in Jellyfin and watched in Bunko. Next episode, keyboard shortcuts, full screen.
- Video extensions (Settings → Video & streaming): Stremio-protocol addons added by manifest URL;
  episodes are looked up by Kitsu, IMDb or MyAnimeList ids from the offline id map, streams in the
  interface language come first, direct and HLS streams play in Bunko (torrents are listed as not
  playable in a browser). Bunko ships no addon.

- Jellyfin import uses the ids Jellyfin already has (TVDB, TMDB, IMDb, AniDB, AniList plugin)
  through an offline anime id map (Fribb/anime-lists, shared, refreshed weekly) and loads AniList
  entries 50 per request: a whole library imports in a few requests. Title search remains only
  for series nothing identifies. Works also load all their seasons in one batched request.
- Phones: Activity moves from the tab bar to the menu (with its count). Anime sheets show an
  episode skeleton while loading instead of the novels notice, and a later season known to belong
  to a work opens the work immediately.

- Jellyfin import shows its progress in the header activity ("Adding Jellyfin anime… 35/120")
  and runs a batch every minute. Settings → Jellyfin → "Disconnect Jellyfin" forgets the server
  and can remove the works it added (works followed by hand stay).

- Anime are whole works: the TV seasons linked on AniList (sequel/prequel) form one sheet with a
  season picker, progress counts episodes across seasons, and opening a later season opens its
  work on that season. Following a season follows its work; entries followed per season before are
  regrouped by the worker (progress converted, duplicates merged). Latest releases and the
  planning show the work with "S2 · Ep. 5".
- Jellyfin import works like Kavita: every series of the anime libraries is followed — the
  catalog work when the AniList plugin id or one clear title match identifies it, otherwise the
  Jellyfin series itself (off-catalog, with its poster). Batches continue every two minutes until
  done; removed works are not re-added. Watched episodes count across seasons.

- Jellyfin libraries get a role (anime, series, films, ignore), detected from the library type and
  name and editable in Settings → Connections; only anime libraries feed anime sheets and automatic
  following, and the Jellyfin AniList plugin id is used directly when present. Changing roles or
  the watching user re-reads Jellyfin.
- Sources can be searched and chosen for a work outside the library (Settings of the work →
  Sources); following it later keeps them.
- General page status (still loading, some providers unreachable) moves to a bell in the header
  instead of interrupting pages.
- The library follows the kind on screen: anime use watching statuses, "new episodes" and "last
  watched" sorts, "watched N" on cards, and hide reading-only tabs. The home says "Continue
  watching" for anime. Hero banners: a capped, gentle zoom with a long soft fade, no blurred copy.

- Jellyfin: connect it in Settings → Connections (address, API key, the user whose watched state
  counts). Bunko indexes series and episodes every 15 minutes (or on demand), links anime by the
  AniList id (Jellyfin AniList plugin) or by title, picks the season from titles like "Season 2",
  shows owned episodes and "Open/Play in Jellyfin" on anime sheets, moves watched progress forward
  and can follow Jellyfin anime automatically when AniList recognises them clearly. The anime's
  settings get a Jellyfin tab to choose the series and season or keep it unlinked (schema v18).
- The universe switcher looks like the other header links and opens a two-group panel (reading,
  video) with a short description per kind. Wide banners keep their own proportions over a soft
  blurred fill instead of being stretched (no more zoomed, blurry heroes).

- Universes: a switcher in the header (hover) and in the phone bottom bar narrows the whole
  interface to one kind (manga, manhwa, manhua, comics, light/web novels, novels, books or anime)
  and loads only it: home, catalog, planning, search and source pages follow it; the library opens
  on it and keeps every kind one tap away; sheets stay reachable. Settings → Account chooses the
  universes offered and whether "Everything" (all together, with kind menus) is one of them.
- Releases and planning show official catalog releases only; chapters seen on linked sources are
  library news, never release dates. The home gets a "Latest episodes" shelf for anime.
- Tag picker: wider, a clear search field, tags in the interface language where a translation
  exists, sorted alphabetically; genres sorted too. Opening a menu closes any other one.

- Anime, phase 1: an Anime kind in the catalog, library and planning (AniList). Anime sheets list
  episodes with titles and stills, the next airing date, studio and duration, and keep the place
  by hand ("Watched episode N", tick an episode to mark everything up to it). The planning adds
  the week's airing episodes of followed anime and popular shows. The universe now links manga,
  novels and anime both ways. No player yet.

- The catalog shows its filters as a visible row on every screen: genre, AniList tags (with
  search; demographics are tags), status, year, season and minimum score, offered only where the
  selected kind supports them. With 18+ shown, 18+ genres and tags and an "18+ only" switch are
  added. Open Library covers load the medium size for faster cards.

- Admins choose what each member may do (connections, extensions, downloads, translation, 18+).
  With 18+ off, extensions marked 18+ are hidden everywhere by default (an account option keeps
  them). Reading progress comes from Suwayomi by default, or Kavita, chosen in Settings; finished
  chapters are marked read in Suwayomi. Account recovery requires a one-time code from the data
  folder; login limits apply per account only. Changing the Kavita or Suwayomi server forgets the
  old server's identifiers. Title-only release matches no longer spread 18+ decisions. Next 16.4.3.

- Volume mode hides boxes on owned volumes and "select all" counts missing volumes; the chapter
  list loads more rows as it scrolls instead of a counter. Loading notices no longer flash and
  move the sheet during background refreshes. "Refresh from Kavita" rescans a work's folder now.
  Same-name catalog ties are broken by owned volume/chapter counts, and unlinked works point to
  the catalog link. The work settings page is wider with a side menu on desktop. The header
  search filters the library and the planning in place (`?q=`). The planning and the home shelves
  show one card per work per day with a chapter range instead of every chapter of a bulk upload.
  Covers retry temporary failures and load four at a time. Latest releases link to the planning.

- Translate owned books, light novels and web novels through a TraDoc instance: connect it in
  Settings → Connections, then choose files, languages, model and result on the work's sheet.
  Either replace the file (Bunko keeps the original outside the library and can restore it) or
  keep both as a separate series. Jobs survive restarts, retry while TraDoc is unreachable and
  rescan Kavita when the translation is installed.

- Audit fixes: automatic downloads now follow the work's current settings when a check returns
  (and a refused lot no longer erases the detected chapters); an update check that exceeds its
  source budget completes instead of rerunning every half minute; download control reads one lot
  instead of the whole history ten times a second. Imported archives are readable by a Kavita
  running under another user. Suwayomi's own download flag no longer hides chapters missing from
  the library. Changing a work's catalog identity keeps its reading position and local chapters.
  Removing every source by hand is respected by background matching (an explicit search still
  links). Browser caches never carry one account's data into another session, and the content
  filter no longer stops caching. Search opens again between 1024 and 1279 px; hidden reader
  controls leave the keyboard order; failed sync/sign-out/key removal and no-op downloads are
  reported; source edits wait for the previous save; books get the Kavita section of their
  settings.

- Gather everything that changes how Bunko treats a work on its own settings page, linked under
  the work's details: chapter or volume unit (with a suggestion when Kavita already holds whole
  volumes), the owned-files declaration, automatic downloads, 18+ classification, display title,
  catalog, sources, Kavita and images. The sheet follows the chosen unit: in volume mode missing
  items, selection and "complete the series" work on whole volumes, and recent chapters not yet in
  a volume stay in their own group. Add a "Search my sources" action that runs the automatic title
  search for a work, from its settings and from the sheet when no source is linked.

- Continue source-association batches while cover/index maintenance is still running, so the
  remaining library queue does not stop after the first two works. Keep pacing, account fairness
  and failure guards. Move source-less works into the library sort dropdown; show the bulk action
  only for that filtered view and submit precisely its current format/status/shelf selection.
- Show actual owned chapters and tomes in sheet summaries and library cards independently of the
  reading-progress unit, avoiding a false zero when only the other kind of file is present.
  Chapters covered by a known complete tome still display their existing Kavita availability.

- Keep likes inside the profile and redirect the former favorites page there. Align home shelf
  fades with the actual mobile scrolling edges and retain the first-card gutter when snapping.
- Prioritize explicit library source associations, persist confident results before slower source
  searches/counts, and start an initially empty matching lane during ongoing maintenance. Bound
  catalog/entry waits, retry transient failures and rotate exhausted extension lanes, preserving
  manual choices, source preferences and account isolation.

- Build release images once per architecture on parallel native amd64/arm64 runners, reuse
  architecture-specific CI caches and publish the exact smoke-tested digests without rebuilding.
  Preserve source checks, both native SQLite smoke tests, provenance/SBOM and recoverable tags.

- Keep catalog, library, planning and title navigation responsive on HTTP/1 LAN installs by
  limiting private artwork transfers to two, loading near the viewport and cancelling obsolete
  images on scroll/navigation. Cache Metron artwork privately on Bunko's origin, bound cover
  and JSON waits, and make every configured catalog category progressive. Failed catalog
  snapshots become partial results with paced recovery instead of endless loading placeholders.

- Refresh reader neighbours independently of cached pages, so newly downloaded chapters become available during reading; keep each chapter's own page, scroll and resume state when navigating. Avoid redundant progress/identity writes and defer next-chapter prefetch until the last three pages.

- Display search/catalog results and source chapters incrementally as each provider responds. Show owned rows immediately and retain selection/read/download actions while slower work continues. Open known-card sheets from their available metadata while details load; preserve content on errors and avoid perpetual failed-provider loading loops.

- Persist reliable automatic source matches for followed works directly from title discovery, refresh library/chapter state after completed scans, and request release updates when sources change. Retry transient matching failures after five minutes; language or extension changes requeue source-less works. Manual choices and dismissals remain authoritative.

- Show when search, title sheets and release feeds are still being completed, refresh pending data automatically and report partial source failures. Show the displayed/total chapter count and avoid premature empty or “complete series” claims.
- Correct misclassified owned files from a small button beside the existing chapter/tome switch, in tome view. Reuse chapter-style rows and reader actions for owned tomes, without additional counting menus or stock pills. Keep future chapter downloads separate, provide owned-volume reading with the correct progress unit, and make the declaration reversible. Library totals now distinguish chapters and tomes.

- Favor sources matching Bunko's interface language in live search and title source suggestions. Manual interface choices now reach fetch/SSE requests; matching title relevance still comes first, other selected languages remain available, and saved filters/links are preserved.

- Show BD/comic covers in catalog and search cards by resolving Metron issue artwork on demand, including previously cached series. Keep provider pacing and reuse the issue cache.
- Search Metron alternative names as well as primary names, and prevent a previous query's full results from masking the next query's fast results.

- Preserve reader completion when moving immediately to the next chapter, and flush intermediate positions on navigation or exit.
- Keep distinct catalog works with conflicting provider identities, creators or publication years instead of merging homonyms by title.
- Discover all formats across AniList, Open Library, MangaUpdates and configured Hardcover/Metron catalogs. Results arrive progressively, retain provider pagination and report partial outages.
- Classify cold web-novel pages in the background without waiting for every detail sheet; keep upstream pacing and require positive web-novel evidence.
- Write the downloaded source variant's language into ComicInfo, omitting unknown/multilingual values.

- Preserve existing CBZ files on import conflicts. New works receive separate stable folders, including homonyms; matching import fingerprints make interrupted publication retryable without replacement.
- Keep partial chapter imports separate from complete-volume ownership, so later chapters in the same tome are detected and downloaded.
- Scope chapter imports, archive pointers, jobs, observations and batches to their Suwayomi connection. Switching servers preserves local files/history, detaches obsolete numeric source links and blocks old batches from running against the replacement server.

- Catalog credentials are shared across accounts and managed by administrators; everyone can use configured catalogs while personal libraries, service connections and caches stay separate. Existing catalog credentials migrate once from the oldest administrator, without merging different users' keys.
- Metron accepts an API token without a username, with priority over the retained password connection. Settings include a direct token link and step-by-step Google Books key setup in all five interface languages.
- Shared catalog changes refresh each account's release feed on its next request, including when the regular twenty-minute refresh window has not elapsed.

- Downloaded chapters show up right after Kavita's scan; chapters you own only as files appear in the table and open in the reader; the table shows all chapters by default and folds the range picker.
- Sources: one shared request budget per Suwayomi server across accounts (interactive first), health no longer counts Bunko's own queue, stale "slow" states clear quickly; popular/latest requests match Suwayomi's own web UI and extension errors are reported in full.
- Matches: search sources with another name; choose whether Bunko's cover is pushed to Kavita. One "Read" button (Bunko reader, Kavita in its menu); status centered on phones; sign out in the phone menu.
- Downloads refresh their Kavita series immediately after scanning, including newly created series, with bounded polling and durable retry.
- Chapter lists include owned chapters missing from linked sources; the reader can open their local CBZs and retain page progress without Suwayomi.
- Accounts sharing a Suwayomi server share its request budget, with fair background scheduling and reserved interactive capacity. Slow/error health expires quickly and never blocks an interactive retry.
- Source browse follows the official WebUI request shape; sanitized extension errors retain their full explanation.
- Source matching accepts a custom search query and returns all scored hits. Kavita cover synchronization can be disabled per work and restored promptly.

- Matching scans your installed sources in your chosen source languages only (not every language variant), merges duplicates, and shows each result's language.
- Fixed: many sources showed "not found" and were skipped by search and matching because their extension carries a mature-content flag; sources are never hidden by the content filter anymore (it applies to works only).
- Settings → Catalogs: optional free keys for Google Books (new novels, books, comics, LN volumes), Metron (comics catalog and weekly issues), Rakuten Books (new Japanese LN volumes) and Hardcover (novel catalog), each with a Test button. Nothing changes without keys.
- Count a work in volumes (tomes) or chapters from its title sheet: progress, new releases, the chapter table and automatic downloads follow the choice (chapters of an owned volume are never downloaded again).
- New volumes and editions in the release feed from Google Books and the BnF catalog (novels, books, comics, light novels), shown as "Vol." cards on the home page, the feed and the planning.
- Web novels you follow on Royal Road get their new chapters from its RSS feed.
- Library formats follow your Kavita libraries: a series in the Kavita library chosen for novels (or books, LN, manga…) is classified as such, recomputed on every reindex and whenever library targets change; "Reindex now" always runs.
- Each account picks its media folder in Settings → Kavita libraries: `/library` or any subfolder, with any name; renaming an account never changes paths again. Existing setups are kept (the first account gets `/library` back when another account's old folder was blocking it).
- Fixed a home page crash after updating: cached responses are versioned, the home feed always has every row, an unavailable books catalog no longer breaks the page, the browser cache is tied to the build, and a recovery screen clears cached data instead of a blank error.
- Light novels, web novels, novels and books are now separate formats: novels and books come from Open Library (catalog, search, title sheets), LN/WN releases keep their own home rows; Kavita targets per format.
- A Kavita series can be linked to the right catalog work for good, and you can choose the name shown for any title (catalog, alternative titles, Kavita name, or your own).
- Source matching scans every installed source, not only the ones selected for global search.
- Catalog toolbar: formats, then view (catalog / latest chapters / new series), a folded Filters panel and sort on one line, with removable filter chips.
- Phones: a menu button for downloads, sources and settings; dropdowns close on a second tap. Home: the selected hero thumbnail is the largest; comics, LN and WN latest-release rows. Reader: arrow keys always go to the next/previous page.
- Built-in reader: read any chapter straight from your sources (or from your library files when already downloaded) in manga (right-to-left), left-to-right or webtoon mode, with next pages preloaded, resume where you stopped, and chapters marked read when finished. "Read" / "Resume" on every title and a read button on each chapter.
- Volumes: chapters carry their volume when sources give it; title sheets can show chapters grouped by volume and select a whole volume; downloads are named with the volume for Kavita.
- Comics & BD as a format: library filter, Kavita target, source search, reader. There is no public comics catalog, so the catalog points to your extensions.
- Faster: instant first search results (local and cached) refined when every provider answers, image cache housekeeping off the request path, incremental Kavita sync, a page frame instead of a blank screen while signing in, and priority loading for the first covers.
- Accounts can be renamed (by an administrator in Settings → Users, or by yourself in My account); you stay signed in. A `/library/<username>` mount must be renamed in the compose file too.
- Multi-user: every account is a separate Bunko instance with its own settings, Suwayomi and Kavita connections, library, downloads and content filter (administrators also manage accounts in Settings → Users). The existing installation becomes the first account unchanged — same session, same `/library` mount; additional accounts mount their Kavita folders under `/library/<username>`.
- Per-work content filter override from the title sheet, applied everywhere.
- Library: "All" and "Updates" tabs; reading statuses moved to a dropdown next to the sort.
- Settings show one section at a time on desktop too.
- Home hero uses the portrait cover on phones; opening a dropdown no longer hides the page scrollbar.
- API: per-work content filter overrides, matched across provider identities on every catalog and library surface.

- Fixed: followed series could disappear from the library because of source metadata. The content filter now relies on explicit ratings only, the library says how many titles it hides, and changing it refreshes every page.
- Fixed: a source's whole back catalogue showed up as "latest releases". Source releases use the chapter's real upload date; first sightings are never "new".
- Home: the weekly top 10 keeps its last good list instead of going blank, and the hero resolves catalog banners.
- Custom dropdowns everywhere (no white popups, no focus rectangles), no zoom on phone inputs, catalog no longer stuck empty on phones, settings open section by section on phones; "Language & display" section name.
- Faster warm responses for home, releases and planning.
- Chapter-by-chapter release feed (MangaUpdates + MangaDex + your sources) with release times: home hero, latest chapters per format on the home page, and a "Latest chapters" view in the catalog (50 at a time).
- New Planning page: the week Monday–Sunday with release times, actual releases for past days and the usual release day (estimated) for the coming ones; format filters and "My library only".
- Home: resume, weekly top 10 (all formats), latest chapters per format. Catalog keeps its default view and adds "Latest chapters" and "New series" switches; genres fit on one line and expand; filters on one line.
- Library updates moved into the Library page ("Updates" tab); the Updates page now redirects there. Planning replaces it in the navigation.
- Content filter in Settings → Language & display.
- Kavita scans work (the scan API needs the key in its body, from an admin account); Settings warn when the key is not an admin key, and title sheets say whether the cover reached Kavita.
- Downloads page lists every chapter with its own state, progress and error; one failing chapter no longer fails the series, failed chapters can be retried alone, and finished batches can be removed.
- Title sheets: cover and details on the left with the Matches button at the bottom, title and chapters on the right; the latest 15 chapters with "See more" and an inner scroll; "Select all" covers every chapter of the filter; 3-line synopsis.
- Feedback is calmer: temporary toasts at the bottom, ⓘ bubbles for minor caveats, clear notices above the chapters for real problems.
- Matches: Catalog, Sources and Kavita as three rows with a state each; automatic sources prefer the most relevant then the most complete (up to three); source search lists working sources first.
- Dark native dropdowns (Brave), chevrons off the edge, rounded focus rings; wider layout on large screens.
- Downloads no longer fail with "invalid values" when a title uses a cover served by Bunko; downloads and tracking take artwork from the server's own record.
- Much lower CPU: library reads aggregate in SQL and are memoized, SQLite runs in WAL mode, the worker wakes on events instead of every 1.5 s, and the update cycle no longer recomputes the whole library per title.
- Covers of followed titles are downloaded once and served by Bunko with long-lived caching, so they no longer reload or depend on sources being up.
- Lighter UI: download polling slows down when idle and large blur effects were replaced by gradients.
- Loaded data stays loaded: images from Kavita and sources are cached on disk, catalog metadata persists across restarts, the automatic cover is fixed once it works (and pushed to Kavita), and the browser keeps the last library and sheets between visits. Background activity no longer refetches whole pages.
- Title backgrounds show only the catalog work's own banner: none when there is no banner or the title is off-catalog, and they can be hidden per title (Matches → Images).
- A visible "Matches" button on every title; layouts checked from 360 px to desktop.
- Banner visibility choices persist per followed title and reset to automatic when changing its catalog identity.

- Kavita covers load on stable Kavita (the image API needs the key as a query parameter).
- Source matching runs continuously in the background instead of three titles per update cycle; progress shows in the header and the library, and cards say when sources are pending, being searched or not found ("To check" filter).
- Covers fall back automatically when an image fails; any cover from the live source scan can be chosen without linking that source.
- The Matches panel is reorganised in tabs (Work, Sources, Kavita, Cover) with a save status, and starts the source scan by itself.
- One "Matches" panel per title: catalog work (or off-catalog), sources with their latest chapter (scan all, reorder, remove wrong ones), Kavita series, and cover (automatic, or picked from the catalog, a source or Kavita).
- Followed titles without sources are matched to sources in the background; each source's latest chapter is refreshed for the whole library, so release counts stay current without opening a title.
- Kavita libraries: a format can be set to "no library"; manhua no longer falls back to the manga library.
- Renamed to **Bunko**, with its own logo and browser icon (old `KAVISEERR_*` variables and database still work).
- Kavita folders are mapped automatically through the single mounted folder; each format gets a suggested library, and downloads refuse to run without a target instead of landing in the mount root.
- The library mirrors Kavita: every Kavita series is followed automatically, matched to the catalog when possible (cover pushed to Kavita) or kept as an off-catalog entry with its Kavita cover.
- Wrong matches can be fixed from a title sheet (catalog work and Kavita series); the released chapter count uses the highest of catalog, sources and Kavita.
- Accounts: choose a username and password on first start (no more token sign-in), change it in Settings, reset with `BUNKO_RESET_ACCOUNT=true`. The bearer token remains for API clients.
- Bunko now downloads chapter pages from Suwayomi and builds Kavita-named CBZ files itself (no Suwayomi download queue or storage), with its own pausable download engine.
- Kavita libraries: choose a target library folder per format, index existing Kavita series, show what you already own, skip owned chapters, follow series already in Kavita.
- Sources: longer deadlines with a concurrency limit, and readable error reasons (Cloudflare, HTTP error, login required).
- Fix: the published image was missing the title-sheet and source-matching API routes.
- `docker-compose.yml` now runs Bunko alone against an existing Suwayomi and Kavita (with `.env.example`); the bundled Suwayomi + FlareSolverr stack moved to `docker-compose.full.yml`. README rewritten around a first launch.
- New interface ("Cinéma × Librairie"), rebuilt from scratch: home with featured hero, Top 10 and shelves; Catalog with type/genre/status/sort; two-level search with off-catalog source hits; source browsing with extension filters; title sheets with automatic French-source matching, source priorities, reading status, chapter table (missing/unread/ranges/versions) and bulk download; library shelves with read/owned/released progress; new-chapter feed; downloads with pipeline steps and engine controls; sources, extensions and repositories; settings with modules. Desktop and mobile.
- Interface in English, French, Spanish, German and Italian, with a key/placeholder parity test.
- Backend: discovery and title sheets (AniList, MangaDex→AniList, MangaUpdates, Suwayomi), reading formats and origins, doujinshi and content filtering and relevance ranking, automatic source matching stream, service status, library v2 (statuses, Kavita reading progress, imported-chapter ledger), source preferences and health, source filters and browsing, durable update feed with scheduling, downloader controls.
- Docker browser login fixed: Origin is compared with the incoming Host; cross-site requests stay rejected.

- French responsive interface: metadata poster search and quick search, tracked media, installed-source SSE search, merged chapter variants/ranges, live downloads, extension actions and editable integration settings.
- HttpOnly-session login, explicit saved-secret clearing, independent service errors, keyboard dialogs and reduced motion; real API data only.
- Frontend check passes with 26 tests. Docker browser acceptance remains blocked by the existing backend Origin comparison; no public release is claimed.

- Initial backend: SQLite/FTS5, cascade search, live FR source search and catalog synchronization.
- Suwayomi extension management, merged chapters, durable downloads and retryable Kavita CBZ imports/scans.
- Interactive Sonarr/Prowlarr release search and provider-correct grabs.
- Authenticated API, redacted/encrypted settings, tracked media and automatic chapter checks.
- Docker source stack and shared frontend contract.
