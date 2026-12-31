# AGENTS.md - Agentic Coding Guidelines

This file provides guidance for AI agents operating in this repository.

## Project Overview

**@involvex/youtube-music-cli** is a Terminal UI (TUI) music player for YouTube Music, built with React and TypeScript using Ink for terminal rendering. It features search, playback controls, queue management, and multiple UI themes.

## Build Commands

### Development

| Command             | Description                                             |
| ------------------- | ------------------------------------------------------- |
| `bun run dev`       | Start in watch mode (TypeScript compilation)            |
| `bun run dev:watch` | Watch mode with auto-restart                            |
| `bun run build`     | Compile CLI to `dist/source/` and web UI to `dist/web/` |
| `bun run build:web` | Build web companion only (`web/` → `dist/web/`)         |
| `bun run start`     | Run compiled CLI binary (`dist/source/cli.js`)          |
| `bun run clean`     | Remove `dist/` directory                                |

### Code Quality

| Command                | Description                                            |
| ---------------------- | ------------------------------------------------------ |
| `bun run format`       | Format code with `bun fmt` (config in `bunfig.toml`)   |
| `bun run format:check` | Check formatting without modifying (`bun fmt --check`) |
| `bun run lint`         | Lint code with ESLint                                  |
| `bun run lint:fix`     | Fix linting issues automatically                       |
| `bun run typecheck`    | Type check via `bun check` (no emit)                   |
| `bun run prebuild`     | Run format → lint:fix → typecheck (used before build)  |

### Testing

| Command                                        | Description                      |
| ---------------------------------------------- | -------------------------------- |
| `bun run test`                                 | Run full test suite (`bun test`) |
| `bun test tests/<file>.test.js`                | Run specific test file           |
| `bun test tests/<file>.test.js -t "test name"` | Run single test by name          |

Example - run single test:

```bash
bun test tests/player-service-mpv-args.test.js -t "gapless playback"
```

## Code Style Guidelines

### General Principles

- **ESM Modules**: Project uses `"type": "module"` - all imports use ES syntax
- **Bun Runtime**: Use Bun as the runtime and package manager (`bun run`)
- **Strict TypeScript**: Project uses `@tsconfig/bun` with strict mode enabled

### Imports & Module Organization

- **Extensions Required**: Include `.ts`/`.tsx` extensions in imports (compiler rewrites them)
- **Organized Imports**: `bun fmt` sorts imports and `package.json` when `sortImports` / `sortPackageJson` are enabled in `bunfig.toml`
- **Import Order**: Prefer React → external libs → internal services/types → relative paths

### Formatting

- **Tool**: `bun fmt` only — Prettier is not used; do not reintroduce it
- **Config**: `[fmt]` in `bunfig.toml` (`printWidth` 80, 2-space indent, semicolons, double quotes, trailing commas `all`, arrow parens `avoid`)
- **Check**: `bun run format:check` / `bun fmt --check .`
- **No Comments**: Avoid adding comments unless necessary

### Naming Conventions

| Element                | Convention               | Example                          |
| ---------------------- | ------------------------ | -------------------------------- |
| Files (components)     | PascalCase               | `PlayerControls.tsx`             |
| Files (services/hooks) | kebab-case               | `player.service.ts`              |
| Files (types)          | kebab-case               | `player.types.ts`                |
| Functions              | camelCase                | `getPlayerService()`             |
| Components             | PascalCase               | `PlayerControls`                 |
| Hooks                  | camelCase (prefix `use`) | `usePlayer()`, `useKeyBinding()` |
| Constants              | SCREAMING_SNAKE_CASE     | `MAX_QUEUE_SIZE`                 |
| Types/Interfaces       | PascalCase               | `PlayerState`, `Track`           |

### TypeScript Guidelines

- **Explicit Types**: Always type function parameters and return values
- **Type Imports**: Use `import { type Foo }` for types only
- **Avoid `any`**: Use `unknown` when type is truly unknown
- **Unused Variables**: Prefix with `_` to ignore (e.g., `_event`)

```typescript
// Good
function playTrack(track: Track): Promise<void> { ... }

// Good - unused param
function handleEvent(_event: KeyboardEvent): void { ... }
```

### React & Ink Patterns

- **JSX Runtime**: Automatic (`jsx: "react-jsx"`) - no React import needed
- **Text Wrapping**: ALL text must be wrapped in `<Text>` components
- **Box Usage**: Use `<Box>` with flexbox-style positioning for layouts
- **Custom Hooks**: Must throw if used outside provider

```typescript
// Good - text in Text component
<Box>
  <Text>Hello World</Text>
</Box>

// Bad - raw text outside Text
<Box>
  Hello World
</Box>
```

### Error Handling

- **Service Errors**: Catch and log with logger service, return meaningful errors
- **Async Operations**: Always handle promise rejections
- **User Feedback**: Display errors via UI notifications when appropriate

### File Organization

```
source/
├── components/       # UI components organized by feature
│   ├── layouts/
│   ├── player/
│   ├── search/
│   └── common/
├── contexts/         # React contexts
├── hooks/            # Custom hooks
├── services/         # Business logic (stateless/singleton)
├── stores/           # State management (Context + useReducer)
├── types/            # TypeScript type definitions
└── cli.tsx           # Entry point
```

## Architecture Patterns

### State Management (Provider + Hook)

All stores follow this pattern:

1. Provider component wraps children
2. Custom hook throws if used outside provider
3. Action-based reducers for state transitions

Example: `source/stores/player.store.tsx`

### Service Layer

Services provide abstraction over external dependencies:

- Stateless or singleton pattern
- Use getter functions: `getPlayerService()`
- Located in `source/services/`

## ! Testing

- **Framework**: bun:test
- **Location**: `tests/*.test.js`
- **TUI Testing**: Use `ink-testing-library` for terminal output assertions
- **Import**: Use `ts-node/esm` registration for TypeScript imports

## Common Patterns

### Keyboard Events

Use `useKeyBinding` hook instead of raw stdin listeners to avoid `MaxListenersExceededWarning`.

### Audio URLs

Always sanitize audio URLs to prevent shell injection. Stream URLs for downloads come from **yt-dlp** (primary), then **youtubei.js**, then **Invidious** (with persisted instance health / auto-discovery). Playback passes watch URLs to mpv/yt-dlp directly.

### Store Usage

```typescript
// In component
const { currentTrack, isPlaying } = usePlayer();

// Provider must wrap component tree in app.tsx
<PlayerProvider>
  <App />
</PlayerProvider>
```

## Key Files Reference

| File                                | Purpose                                 |
| ----------------------------------- | --------------------------------------- |
| `source/cli.tsx`                    | CLI argument parsing with meow          |
| `source/app.tsx`                    | Root React component, sets up providers |
| `source/stores/player.store.tsx`    | Player state management                 |
| `source/stores/favorites.store.tsx` | Favorites state management              |
| `source/types/player.types.ts`      | Player type definitions                 |
| `source/services/player/`           | Audio playback service                  |
| `eslint.config.ts`                  | ESLint flat config                      |
| `package.json`                      | Dependencies and scripts                |

## Commands Reference

```bash
# Development
bun run dev          # Start development
bun run build        # Build for production
bun run start        # Run built binary

# Quality
bun run format       # Format code
bun run lint:fix     # Fix lint issues
bun run typecheck    # bun check
bun run test         # Run tests

# Single test
bun test tests/player-service-mpv-args.test.js -t "test name"
```

## CLI Subcommands

```
youtube-music-cli                    # Interactive UI
youtube-music-cli play <track-id>    # Play track
youtube-music-cli search <query>     # Search and play
youtube-music-cli playlist <id>      # Play playlist
youtube-music-cli --theme=matrix    # Set theme
youtube-music-cli --headless         # Run without TUI
youtube-music-cli --web              # TUI + bundled web companion (0.0.0.0:3000)
youtube-music-cli --web-only         # Web companion only
youtube-music-cli --web --host 127.0.0.1 --port 8080
youtube-music-cli --win32            # Windows immersive mode (Bun native)
```

## Learned User Preferences

- Do not create git commits unless the user explicitly asks
- Verify build, test, and lint pass before declaring work complete
- Prefer direct communication; avoid filler acknowledgments and apologies
- Win32 immersive player volume should match Ink TUI: `=`/`+` for up and `-` for down (not arrow keys)

## Learned Workspace Facts

- Win32 immersive mode (`--win32`, `bun run dev:win32`, `build:win32`) lives under `source/immersive/` and is separate from the Ink TUI
- Immersive library and search overlays share helpers in `source/immersive/actions/playback-actions.ts`; shortcuts include `=`/`+`/`-` (player volume), L/P/E (library), Shift+S (shuffle), R (repeat), `,` / Ctrl+, (settings), Tab/Ctrl+A/Ctrl+L/+/- (search filters and limit), Shift+D (download), M (mix), F (favorite), Shift+Left/Right (seek ±10s), and Y (lyrics overlay); tray right-click offers Settings and Exit
- Live Streams (`VIEW.LIVE_STREAMS`, Ink `Shift+V`, immersive `v`) is a curated yt-dlp/mpv catalog in `source/data/builtin-live-streams.ts`; plays via `PLAY_STREAM` / `toRadioStation` (`source: 'live-catalog'`); Radio Streams (`Shift+I` / `i`) remains Radio Browser + regional builtins
- Queue & History (`Shift+H` / `VIEW.HISTORY`) merges playback queue + recently played in a compact scrollable list; queue persists via `player-state.json`; Search/Favorites use `W` (add to queue) and `Y` (play next / `PLAY_NEXT`); search result limit uses `]` / `[` (re-fetches)
- Immersive settings overlay mirrors Ink TUI with 34 rows (`IMMERSIVE_SETTINGS_COUNT` in `source/immersive/settings/settings-items.ts`); includes Theme cycle, Prefer Local Playback, Show Album Art, Recording Max Minutes (`recordingMaxMinutes`), Cookies From Browser / Cookies File for yt-dlp bot checks, mpv Extra Args (`mpvExtraArgs`), and Smart Playlists Refresh On Launch
- `playback-actions.ts` types music calls via `ImmersiveMusicService` instead of importing `getMusicService()`, so immersive bun:test tests avoid loading the heavy YouTube API module
- Immersive stdin uses raw `process.stdin.on('data')` without escape buffering; `Ctrl+,` on Windows Terminal may need `\x0c` plus CSI u sequences in `key-parser.ts`
- Windows FFI uses only `@bun-win32/user32` and `@bun-win32/kernel32` (not `@bun-win32/terminal`, combase, or shell32), dynamically imported via `source/immersive/native/win32-ffi.ts`; major `@bun-win32/*` upgrades must bump user32 and kernel32 together (shared `@bun-win32/core` 2.x)
- Shared mpv IPC sync lives in `source/services/player/mpv-event-policy.ts` (Ink `player.store.tsx` and immersive `immersive-app.ts`): EOF pause suppression, 15s advance grace during track transitions, 3s playback stall watchdog, advance debounce
- Session resume uses `getResumeOffsetSeconds` (`source/services/player/resume-offset.ts`): `RESTORE_STATE` keeps `progress`, and the first YouTube `loadfile` gets `start=` when the offset is above 3s and not in the last 10s. Streams and later next/previous plays start at 0. Reattach and IPC reconnect never send `loadfile`
- Immersive shuffle uses `playbackOrder` in `source/immersive/state/queue-state.ts` for advance, previous track, and UP NEXT preview; Random Favorite queues all favorites starting at a random index (not a single track)
- Run immersive bun:test tests with `--timeout=60s` / per-test `{timeout: 60_000}` — default can timeout when heavy modules load; coverage in `tests/immersive.test.js` and `tests/favorites.test.js`
- Ink TUI and immersive share favorites via `getFavoritesManager()` in `source/services/favorites/favorites.service.ts`, persisting to `~/.youtube-music-cli/favorites.json` (`schemaVersion` + `tracks` + `lastUpdated`); do not write favorites before hydration completes; `saveFavorites()` refuses empty overwrite unless `allowEmptyOverwrite`; tests must use `resetFavoritesManagerForTests()` / `setFavoritesFilePathForTests()`
- Listening history persists to `history.json` with configurable `maxHistoryEntries` (`0` = unlimited, default; positive = keep newest N); Ink records via `HistoryProvider`, immersive via `recordListeningHistoryPlay()`; refuse empty overwrite until hydrated; loading config remaps legacy default `2000` → `0` so stats are not stuck at 2k plays
- Debug logs write to `~/.youtube-music-cli/logs/debug-YYYY-MM-DD.log` (14-day prune, 5MB mid-session rotate); honor `logFilePath` via logger + `logs-handler`
- YouTube bot checks: set Settings → Cookies From Browser (Edge on Windows) or Cookies File; mpv gets `--ytdl-raw-options-append=cookies…`; Stats (`o`) share with `S`/`E` or `ymc stats --share`; `ymc recap` / `ymc stats --recap` writes `~/.youtube-music-cli/recap.html` (genres via MusicBrainz cache `artist-genres.json`; radio/live tune-ins from append-only `radio-station-history.json`); Windows clipboard uses PowerShell `Set-Clipboard`, not `clip.exe`
- mpv 0.41+ subtitle language uses `--slang=en` in `buildMpvArgs`, not `--sub-lang=en` — the old flag makes mpv exit immediately when subtitles are enabled; `PlayerService` uses `playGeneration` to invalidate stale `play()` promises after `stop()`, `isValidIpcPipePath()` for Windows pipe paths, and aborts stale IPC connect retries on stop
- `SET_ERROR` in `player.store.tsx` sets `isLoading: false` and, only when `error` is non-null, `isPlaying: false` (clearing with `null` must not force paused UI while mpv still plays)
- When Windows named-pipe IPC drops, `PlayerService.pause()`/`resume()` reconnect via `tryReconnectIpc()` before commanding mpv; reconnect uses a short retry budget (`maxIpcReconnectAttempts` × ~100ms) so pause/resume stay responsive; if reconnect fails, orphan mpv is left running (not killed) so a transient pipe blip does not hard-stop playback
- Ink TUI and immersive stall watchdogs attempt IPC reconnect when progress freezes while mpv is still alive
- Downloads prefer **yt-dlp** (`--continue` resume), then youtubei.js stream URLs, then mpv `--stream-record`; Shift+D enqueues into the persisted multi-job queue (`download-queue.json` via `DownloadQueueService`); Ink manager is `Ctrl+Shift+D` (reorder pending, cancel/remove, clear finished); headless `ymc download` and `ymc download --stdin` still run a one-shot batch; progress via `formatDownloadProgress`
- Successful downloads upsert `~/.youtube-music-cli/downloads-index.json`; filenames are `{title} [{videoId}].{ext}` with legacy title-only fallback; playback prefers local files via `resolveTrackPlayUrl` / `preferLocalPlayback` (Settings toggle, default true) in Ink, immersive, CLI, and web
- Live recording (`LiveRecordingService` in `source/services/recording/live-recording.service.ts`) is separate from downloads: `ymc record <builtin-id|url|youtube-id> [--duration N] [--output-dir path]`, Ink Live Streams and Radio `Ctrl+Shift+R`, immersive `Ctrl+R`, web Live record button; `recordingMaxMinutes` (0 = unlimited) applies when `--duration` is omitted; graceful stop is SIGINT → SIGTERM → SIGKILL with `.part` salvage, `cancel()` deletes all recording files; output is `{name} [{tag}] {timestamp}.%(ext)s` under `recordingDirectory` (default `~/.youtube-music-cli/recordings`, fallback `<downloadDirectory>/recordings`); tests inject a fake `spawnProcess` (`tests/live-recording.test.js`)
- `downloadFormat` accepts `mp3` (default, unchanged) / `m4a` / `flac` / `ogg` (`DOWNLOAD_FORMATS` in `source/types/config.types.ts`); conversion args are built by `buildFfmpegConvertArgs()` — FLAC embeds cover as attached pic, OGG/Vorbis as base64 `METADATA_BLOCK_PICTURE` because ffmpeg's ogg muxer rejects video streams; queued jobs snapshot their format at enqueue
- Agent skills are canonical under `.agents/skills/` (project-focused set + `ymc-playback` / `ymc-downloads`); sync to `.claude/skills` with `bun run sync:skills`. Keep `.agents` / `.claude` / `.cursor` / `.opencode`; do not vendor `.gemini` / `.kilo` / `.kilocode`. Plans live in `docs/superpowers/plans/`. MCP is editor-local, not a repo config.
- Invidious instance health / discovery lives in `source/services/invidious/invidious-health.service.ts`, persisted to `~/.youtube-music-cli/invidious-health.json` (24h discovery TTL from `api.invidious.io/instances.json`)
- Web companion lives in workspace `web/` (Vite + React); `bun run build` always runs `build:web` into `dist/web/`. Served by `source/services/web/` (`--web` / `--web-only`). Static path resolution is `resolveWebDistDir()` in `static-file.service.ts`. Keep root/`web` `react` and `react-dom` pinned to the same version (19.2.8) to avoid React error #527
- Web `/audio?url=` SSRF guard lives in `source/services/web/safe-outbound-url.ts` (`assertSafeOutboundProxyUrl` / `fetchSafeOutboundUrl`): blocks private/link-local/metadata IPs + localhost-like names, DNS-checks hostnames, and re-validates each redirect hop before `fetch`
- Lyrics: word-level karaoke sync uses the native Musixmatch richsync client in `source/services/lyrics/musixmatch.service.ts` (token persisted to `~/.youtube-music-cli/musixmatch-token.json`, 10-min TTL, captcha retry, cookie-redirect dance) with LRCLIB line-sync fallback in `lyrics.service.ts`; gradient/timing helpers are pure functions in `source/utils/karaoke.ts`; themes may define optional `karaoke` hex triples (`sung`/`peak`/`upcoming`) which are format-validated before use. Transient lookup errors are never cached as "no lyrics" — only definitive empty results are
- CLI import/sync must `await getConfigService().flush()` before `process.exit` — `set()` only queues `saveAsync()`, and exit kills the write so playlists never land in `config.json`; YouTube imports keep the source playlist id; `ymc playlist list` / `--name` and `ymc sync <list-index>` resolve local library rows
