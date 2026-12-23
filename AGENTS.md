# Media Logger — Agent Guide

Desktop media tracker built with Tauri v2, React 19, TypeScript, and Tailwind v3 (desktop-only, macOS/Windows). Performance is a core architectural constraint—never regress query caching, virtualization, worker offloading, native image serving, or animation energy-saving.

## Agent Role & Git Workflow

- **Autonomous commits:** Agents are permitted to commit completed work directly without asking for user permission or approval.
- **Commit messages:** Every commit **must** have a concise imperative title line, a blank line, and a clear description body explaining *what* changed and *why*.

## Commands

| Command | Purpose |
|---|---|
| `npm run build` | `tsc && vite build` — primary static check (`strict`, `noUnusedLocals`, `noUnusedParameters`). |
| `npm run tauri:dev` | Launches `Media Logger Development` (`com.medialogger.dev`, isolated test DB). **Only allowed way to run Tauri in dev.** |
| `npm run dev` | Browser-only Vite server (`:1420`). Native DB/FS/image invokes throw; glass/MCP no-op. |
| `npm run tauri build` | Production desktop bundle (`com.medialogger.data`). |

- **Never run `npm run tauri dev` (without the colon):** `lib.rs` aborts startup if a debug binary runs under the production identifier.
- **No test/lint/format runners exist** — do not add any.
- `npm run changelog:sync` requires user `gh` auth; do not run it unless asked.

## Non-Negotiable Contracts

### Dependencies & Tooling
- **Tauri lockstep:** `@tauri-apps/*` npm packages and `src-tauri/Cargo.toml` crates (`tauri`, `tauri-build`, `tauri-plugin-*`) must stay on matching major/minor versions or startup hard-errors.
- **Framer Motion overrides:** `framer-motion` is pinned alongside `motion-dom` and `motion-utils` in `package.json` `overrides`—update them together.
- **Router:** React Router v8 — always import from `"react-router"`, never `"react-router-dom"`.
- **Debug chunk gating:** Inline `import.meta.env.MODE !== "production"` at dynamic `import()` sites in `src/App.tsx` so Rollup strips `/debug` and `DebugHud` from release bundles.
- **No auto-updater:** No updater plugin exists; never reference auto-update.

### UI & Styling
- **Images:** Render local covers **only** via `<CoverImage>` (`src/components/CoverImage.tsx`; uses `containerClassName`/`imageClassName`, no `className`) or `createMediaSources` over `media://localhost/v1/...`. Never use `convertFileSrc()`, asset protocol, blob URLs, or raw `<img>` for local files.
- **Tooltips:** Use `<HoverTooltip>` / `useHoverTooltip` (`src/components/HoverTooltip.tsx`) exclusively. Native HTML `title` attributes are banned app-wide.
- **Grids:** Render card lists through `<VirtualizedCardGrid>` (`@tanstack/react-virtual` over `src/lib/scroll-container.tsx`).
- **Theming & Motion:** Dark-only (`data-theme-mode="dark"`), driven by `--color-*` CSS variables (`src/lib/themes.ts`). Keep all animations finite and respect `useReducedMotion` and `useAnimationPause`.

### Data, Queries & SQLite
- **Query cache (`src/lib/query-client.ts`):** `staleTime` is `Infinity`. Scope all reads under `mediaQueryKeys` (includes DB directory hash + adult toggle) and invalidate explicitly on mutations (`invalidateMediaQueries` / `connectQueryInvalidationBridge`). Award mutations must also invalidate `mediaQueryKeys.review`.
- **DB module imports (`src/lib/db/`):** Inside `src/lib/db/`, import sibling files directly—never `index.ts` or `service.ts` (prevents cycles). External callers import from `src/lib/db`. Preserve `beginPerformanceSpan` hooks in `service.ts`.
- **Schema & migrations (`src-tauri/src/database.rs`):** SQLite `media_logger.db`, table `entries` (do not rename; legacy `jav_log.db` is copied once as backup and left untouched). Forward-only Rust migrations (`DATABASE_SCHEMA_VERSION`, one transaction per bump); booleans are `INTEGER` `0`/`1`.
- **Query discipline:** Use summary projections for grids/lists and fetch full rows (`getEntryById` / `getEntriesByIds`) only for detail views or modals—never `SELECT *` into grids. `searchEntriesPaged` uses keyset pagination `(completion_date DESC, id DESC)` with a separate trailing `NULL`-date block, over-fetch for `hasMore`, and `COUNT` on page 0 only (no `OFFSET`).
- **Adult media:** Filtered in queries via `adultExclusionSql()` / `filterHiddenEntries()` when disabled—never deleted. Cleanup and prewarm (`hasEntries`, `getAllReferencedCoverPaths`) intentionally include all entries. Never `JOIN award_templates` into a query using `adultExclusionSql()` (`entry_type` becomes ambiguous; use `CREDITED_PERSON_SQL` correlated lookup).

### Native Backend & Pipelines (`src-tauri/src/`)
- **Image imports & palettes (`image_service.rs`, `src/lib/image-service.ts`):** Stage via `stageCoverImport` → move into `assets/` via `commitCoverImport` → clean up via `cancelCoverImport`. Store **only relative paths** in SQLite, never image bytes. `cover_palettes` extracts shelf tint colours with recipe-fixed lightness for legibility (bump `PALETTE_VERSION` if recipe changes; always render a non-palette fallback).
- **Network (`cover_search.rs`):** All outbound HTTP runs in Rust (`reqwest` + `rustls`, no OpenSSL, no frontend `fetch`). Cover search defaults off, enforces HTTPS + 32 MiB cap, sanitizes upstream errors, and preserves required TMDB attribution.
- **Windowing (`lib.rs`, `glass.rs`):** Keep the focus-driven opaque↔transparent toggle (prevents macOS WindowServer idle recompositing) and the macOS 46px sidebar traffic-light inset/drag region (`ensure_traffic_light_inset`, hidden in fullscreen).
- **MCP (`mcp.rs`) & Backups (`src/lib/backup/`):** Local MCP server is opt-in, `127.0.0.1` only, bearer-authenticated, and strictly read-only (`query_only` checked on every pooled connection + column allowlist, extended by the startup schema probes). It serves stateless Streamable HTTP with JSON responses (rmcp `legacy_session_mode: false`), so never reintroduce sessions: they expire while idle and break clients on relaunch. Every tool reads through `with_adult_gate`, and join queries qualify the adult filter as `e.entry_type`. Primary client is WackCode, which reads tools only (no prompts or `instructions`) and caps tool descriptions at 1,000 characters. Backups use the Rust `zip` crate (`backup.json` + `assets/`) and validate v2 envelopes before writing.

## Codebase Map

- `src/App.tsx` — Providers, `AppBootstrap` (image service init, delayed prewarm, invalidation bridge), lazy routes (`/`, `/year/:year`, `/search`, `/stats`, `/profiles`, `/awards`, `/collections`, `/backlog`, `/review`, `/settings`, plus dev-only `/debug` and floating `DebugHud`).
- `src/pages/` & `src/components/` — Screen views and feature UI:
  - **Home (`Dashboard.tsx`, `components/home/`):** Full-bleed hero art faded with a CSS mask (never solid colour, preserving glass backdrop), palette scrim, container-queried `HomePosterCard` shelf, `OnThisDayCard`s. Shares `src/lib/entry-context.tsx` rather than importing `MediaCard`.
  - **Stats (`Stats.tsx`, `components/stats/plate/`, `lib/stats-logic.ts`, `workers/stats-worker.ts`):** Fixed non-scrolling 12-col viewport ("Plate"). Fetches thin `StatsEntry` rows once per year; range narrowing and type chips filter in JS without refetching or re-transferring datasets. Main-thread fallback and worker path must stay identical.
  - **Cover framing (`lib/cover-framing.ts`):** Render-time `{x, y, scale}` JSON in `entries.cover_framing` (`object-position` + `scale()`, hero srcset when zoomed); never modifies image files.
  - **Discover (`Discover.tsx`, `components/discover/`, `lib/discover.ts`, `lib/discover-seen.ts`, Rust `discover/`):** The feed comes in sets, identified by start time, that last a day or until Refresh. A set must stay stable across refetches (every library/backlog write triggers one), so key ranking to the set's start and count only views from *earlier* sets (`impressions` in `discover.db`).
  - **Collections (`Collections.tsx`, `components/collections/`, `lib/collections/deck.ts`):** A collection is a deck of cards that never scrolls sideways. Cards must never look smaller than the library's (`YearView`): `fitDeck()` enlarges them when the whole collection fits the window, otherwise keeps the library's size and scrolls, and gives leftover height to the header's hand of cards. Its titles are the library's own `MediaCard` with every detail intact (type, bylines, genres, date, flags): the `pick` prop only adds click-to-pick, the era tint on the edge and scrim, and the horizontal shape. Never give a page its own reduced card. `.reel-primary`, `.reel-round` and `.reel-menu*` are shared with Discover.
  - **Backlog / Collections / Profiles / Review / Awards:** Feature logic in `src/lib/<feature>/` paired with `src/components/<feature>/`.
- `src-tauri/src/` — `lib.rs` (app setup, commands, `media://` protocol, macOS window/menu), `database.rs` (migrations, backup import/export, bulk reorders), `image_service.rs` (derivatives, cache, palettes), `cover_search.rs` (metadata/art providers), `glass.rs` (Liquid Glass / vibrancy), `mcp.rs` (local MCP server), `debug_tools.rs` & `perf_fixture.rs` (dev-only diagnostics, read-only SQL explorer, DB reset, synthetic fixtures).
