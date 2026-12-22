<!-- Tool-neutral project memory. Never put local paths, costs or personal data here. -->
# sekai-reader

## Project goal

A static web reader that turns Project SEKAI Traditional Chinese event and main stories into phone-friendly vertical comics for fans who want to read without the game.

## Stack

- Language / framework: TypeScript, Vite 6, no UI framework (own `h()` helper); Python 3 for the fetch, index and script-compacting tools
- Services: GitHub Actions pipeline started hourly by a Cloudflare Worker cron, Cloudflare Pages (direct upload) + private R2 bucket, Anthropic API (storyboards)
- Test: `npm test`

## File layout

- `src/scenario/` — `.asset` → episode model (`parseScenario`), per-line Spine chibi from the costume worn (`chibi.ts`), mood labels
- `src/storyboard/` — storyboard types, validation, rule-based fallback board, per-episode board fetch (`/storyboards/{sid}.json`, served and emitted by the plugin in `vite.config.ts`)
- `src/render/` — comic renderer (`comic/`: panels, who gets a figure and who a name plate on the bubble `cast.ts`, bubble shape rules `shape.ts`, SVG outlines `bubbleSvg.ts`, read-out documents (letters, messages, posts) `insert.ts`, backgrounds and effect layers, slanted layout)
- `src/art/` — `CharacterArt` seam: static chibi, Spine chibi (`SpineChibiArt`, on when the manifest lists `chibis`; loader `spine/load.ts`, pose and facing rules in `chibiPose.ts`, the only runtime spine-webgl import in `spine/player.ts`, which keeps the runtime licence notice; later costumes on a page reuse the first one's skeleton parse via `spine/reskin.ts`), fallback name circles
- `src/data/` — character colours and side-character fallback, built on the index's character table
- `src/app/` — hash router, data loading (`load.ts`: `manifest.json`, episodes), event catalog (`catalog.ts`: index wrapper, unit names, box numbers, main-story chapters and episode names), opening curtain once per session (`curtain.ts`, sessionStorage), official event outlines loaded only by the event page (`outlines.ts`), prefs (`storage.ts`: `bw`, `dark`, `lite`, `textsize`, `fav`, `recent`, `pos:*` kept only for the 3 recent episodes), dark mode (`theme.ts`, mirrored by an inline script in `index.html`), 效能模式 (`lite.ts`: Spine chibis drawn once in their pose and held, no animation loop), comic text size 小／中／大 (`textsize.ts`; the narrow-panel layouts switch on container width in em, comic.css), unit easter eggs (`units.ts`), library query model (`filter.ts`: `#library?unit=&q=`), the drawer's 「最近閱讀」: the last 3 events read, each at its latest episode (`recent.ts`), favourite events and main-story chapters (`favs.ts`), views (`views/`: library with its 活動｜主線｜收藏 tabs, event and main-story chapter pages, reader, shared header/drawer)
- `data/` — event index (`tc-event-index.json`: events with episodes, `unit` (card-derived for events the master data leaves `none`) and featured character ids `chars`, main-story chapters `mains` (ids 9000 + chapter id), character table), chibi catalogue (`chibi-index.json`: Spine chibi names, costume → chibi, default chibi per character, character2d → character, never-mirrored chibis; not bundled into the site), official event outlines (`tc-event-outlines.json`: event id → `eventStories.outline`, written with the index, a lazy chunk of the event page), pipeline state (`pipeline-state.json`, edited only by the pipeline)
- `storyboards/` — AI-director storyboards, line numbers only (committed)
- `static/` — committed site files served at the root by the plugin in `vite.config.ts`: `favicon.svg`, `apple-touch-icon.png`, `og.png` (share preview; original art, regenerate with `scripts/build_share_images.ts`)
- `prompts/` — storyboard director prompt
- `scripts/` — `build_episode.ts`, `episode_json.ts` (episode JSON shared with `rebuild_episodes.ts`, which rewrites the published episodes when the parser or chibi catalogue changes), `build_banners.ts` (event and main-story banners, two sizes), `manifest.ts` (shared `manifest.json` writer), `fetch_episode.py`, `check_layout.ts`, `build_share_images.ts`, `build_index.py`, `compact_script.py`, `publish_chibis.ts` (fetched Spine chibis → `assets/public/chibi/`, manifest `chibis`), `check_publishable.ts` (Vite build gate: no episode of a running event), `security_headers.ts` (Cloudflare Pages `_headers` with the CSP, written by the Vite build from the final `index.html`; `jsdom.d.ts` types the part of jsdom it uses)
- `scripts/pipeline/` — hourly pipeline: `state.ts` (queue, spend), `director.ts` (storyboard batches), `run.ts` (phases), `commit.sh`, `setup.sh`, `setup-cron.sh`
- `worker/` — Cloudflare Worker `sekai-reader-cron`: hourly cron that dispatches the pipeline workflow
- `assets/` — git-ignored game assets: `raw/` inputs, `public/` reader files (Vite publicDir)
- `tests/` — Vitest + unittest; `fixtures/` holds an original synthetic script; `real/` skips without assets; `site.surface.test.ts` pins the publishable pages, routes and root files; `security.headers.test.ts` pins the CSP; `tmpdir.setup.ts` gives each run its own temp dir and removes it
- `docs/specs/` — requirement specs; the authority for what to build

## Constraints

- Game assets (`.asset` scripts, backgrounds, character images, and `dist/` which contains them) are never committed; they live only under the git-ignored `assets/`.
- The reader never contacts Sekai-World or Moesekai at runtime, and no page may contain a `sekai.best` or `pjsk.moe` URL or a file picker for downloaded scripts.
- Requests to the asset mirrors, storage.pjsk.moe and storage.sekai.best, go only through `scripts/fetch_episode.py`. Since 2026-12-05 (owner-approved; sekai.best's TC assets stopped updating after event 180) scripts and home banners come from storage.pjsk.moe first, and the same file is asked of storage.sekai.best once only when that fails (404, error, Japanese or invalid); chibis come from storage.sekai.best only. Since 2026-12-23 (owner-approved; sekai.best's Cloudflare blocks non-browser clients since 2026-12-19) backgrounds and character images come from storage.pjsk.moe only (`sekai-jp-assets`). One run fetches at most one event or one main-story chapter (its scripts, backgrounds and character images) within a 40-request budget that counts every request to either mirror, with at least 5 s between requests; runs are started only by the hourly pipeline (or a person, by hand), never in a loop; never write code that scans or enumerates Sekai-World or Moesekai. Exception, approved by the owner on 2026-11-07: after the queue, each hourly run may fetch the home banner only (`--banners`) of at most 4 events whose images are already fetched and that have no banner record yet, one request per mirror each (the fallback only after the primary fails), at least 5 s apart (and 5 s after the run's earlier requests); the list comes from the committed index and pipeline state, a 404 from both mirrors is recorded and never asked again. Since 2026-12-06 (owner-approved) the lane may also ask for the home banner of a running event (its `date` reached, not closed; its scripts and images still wait for the close), at most once a UTC day; while the event runs a 404 is not recorded, so it is asked again the next day. Since 2026-12-06 (owner-approved) the same lane also fetches main-story banners (`unit_story/{name}/screen_image/banner_unit_story.webp`, the 10 names the index's `mains` groups list) in the slots the event banners leave, so a run still asks for at most 4 banners; only for chapters whose scripts are fetched, recorded in `mainBanner` the same way. Exception, approved by the owner on 2026-11-18: after the banners, each hourly run may fetch the Spine chibis (`--chibis`) of at most 4 sets, two requests each (atlas and texture), plus the one skeleton file all sets share (once), at least 5 s apart (and 5 s after the run's earlier requests); the names come from the chibi catalogue as committed at the run's HEAD (`data/chibi-index.json`: the 26 game characters' own chibis, built from the master data; a name the run's own index refresh just added waits for the next run) and pipeline state; a 404 is recorded and never asked again; after any failure the lane makes no further request that day, the third failed try of a set (or of the skeleton) is recorded as missing, and three runs that fail as a whole halt the lane until a person clears `chibiHalted`; the lane runs only while the repo variable `CHIBIS` is `on`.
- An event's story is fetched and published only after the event has closed on the TC server (`closed` in the index, from the master data's `closedAt`); an event without a known close time counts as running. The official fan-work guideline bans posting full episodes of an ongoing event.
- Main-story chapters (the units' unit stories, `mains` in the index; owner-approved 2026-12-06) are fetched like events: same mirrors, budget, gap and fallback, from `scenario/unitstory/`. The guideline allows posting main stories, so they have no close time to wait for; membership in `mains` decides that, never a row field. A chapter is fetched only when no closed event is waiting (events always come first); its banners come through the banner lane above.
- Readers' favourites (owner, 2026-12-07: a later release must never empty them) are user data, not a setting: the localStorage key `sekai-reader:fav` and its format (a JSON array of event ids, newest first) never change, code never removes or overwrites it except by the reader's own ☆ toggle, and the ids it holds keep their meaning (event ids from the master data; main-story chapters `9000 + chapter id`). A new format must read the old one and keep every id; ids the index no longer lists stay stored.
- Storyboards contain structure only (line numbers, framing); dialogue text must never be written into a storyboard.
- No full-panel halftone and no animated SVG filters in the comic (user-rejected noise; iOS performance).
- Only never-edit paths (any edit is wrong: applied migrations, raw source files) are mirrored in `kit.toml [protected]`, one glob per line; a rule about how to change a file stays prose here.

## Conventions

- Docs, prose and commit messages in Traditional Chinese; code comments in English, only for invariants, cross-file coupling and non-obvious reasons.
- Every rendered line carries `data-r`; tests assert each line appears exactly once, keep that invariant when adding panel types.
- GitHub Actions: top-level `permissions: contents: read`, raised per job only when needed.
- GitHub Actions: pin every `uses:` to a 40-character commit SHA with a trailing `# vX.Y.Z` comment.

## Where to look

- `docs/specs/` — requirements and design decisions
- `docs/DEVELOPMENT.md` — restart, commands, environment variables, deploy, gotchas
