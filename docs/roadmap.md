---
layout: default
title: Roadmap
---

# Roadmap

How ideas in `SUGGESTIONS.md` become concrete work, and what to pick up next.

## Source of truth

- `SUGGESTIONS.md` — proposed features, enhancements, and fixes (priority tags).
- This roadmap — current focus and recently shipped initiatives.
- README + AGENTS.md link here for contributors.

## Shipped (through 0.1.0)

- Crossfade & gapless playback (settings + mpv)
- Equalizer presets
- Volume fade in/out
- AI Chat (Gemini)
- Imports & exports (Spotify / YouTube / JSON / M3U8)
- Stats dashboard
- Plugin system
- **Web companion** — bundled Phosphor Console UI (`--web` / `--web-only`)
- Immersive Windows mode (`--win32`)
- Favorites, shell completions, radio streams, live streams catalog
- Download pipeline (yt-dlp → youtubei → Invidious) + mpv IPC hardening
- History/Favorites save hardening (#23) + clearer error formatting
- Prefer local downloads (`preferLocalPlayback`, downloads index, Local badge)
- Immersive visualizer (`source/immersive/visualizer/`)
- Mix from track / similar tracks (`M` key, `createMixFromResult`)
- Config doctor (`youtube-music-cli config doctor [--fix]`)
- Cookies for yt-dlp (`cookiesFromBrowser` / `cookiesFile` settings)
- Sleep timer (5/10/15/30/60 min presets)
- Version check (24h auto-check)
- Dependency checker (brew/scoop/choco/apt/dnf/pacman install plans)
- Debug logs (daily rotation, 14-day retention, 5 MB mid-session rotate)
- Subtitle support (`--slang=en`, `--sub-scale=1.3`)
- Proxy support (`--http-proxy` + HTTPS_PROXY env)
- Batch downloads (`downloadTracks()` multi-track)
- Downloads index (`downloads-index.json` for local playback preference)
- GitHub Actions release pipeline (cross-platform binaries on tag → GitHub Releases + npm)
- Web favorites/live nav (`web/src/components/favorites/`, `web/src/components/live/`)
- Mood-Based Radio (8 presets: relaxing, energetic, focus, chill, workout, sleep, party, melancholy)
- AI Playlist Generation (`generate_playlist` LLM tool with queue/playlist/both modes)
- LLM tool executor refactored with `ToolExecutorContext` for real queue/playlist dispatch
- **Offline Mode** — Full offline mode with network status indicator (⚠️ Online/📡 Offline in header), Shift+O offline queue UI, periodic network health checks (30s interval), local track detection, download shortcuts (D/Shift+D), seamless fallback to local files
- **Scoop Installation** — `scoop install youtube-music-cli` via `involvex/scoop-ymc` bucket
- **Web v1.1** — Media Session API for lock-screen/media keys, mini-player route (`/mini`), WebSocket sync improvements
- **Lyrics Integration** — Native Musixmatch richsync + LRCLIB fallback with karaoke mode

## Shipped (through 0.3.9)

- **Smart Playlists** — History-based builtins (top week / all-time / rediscover / top artist), Ink + immersive + `ymc smart-playlist`, optional refresh-on-launch

## Shipped (0.3.11)

- **Discovery Queue** — History-seeded endless radio (`ymc discover`, Ink home / Suggestions `d`, immersive Library), suggestion-based refill for artist/mood/genre/album radio, and top-artist deep dive enrichment beyond played tracks

## Shipped (0.3.12)

- **Downloads Enhancement** — Headless `ymc download`, cancel in-flight batches (Shift+D / Ctrl+C), and yt-dlp `--continue` resume for partial `.source` files

## Shipped (session reliability batch)

- **Background OAuth refresh** — Interval refresh while TUI / immersive / web run; cookie sessions skipped; transient failures keep credentials; `invalid_grant` signs out
- **Playlist pull diffs** — `ymc sync` reports added / removed / unchanged track counts after a successful fetch

## Shipped (two-way playlist sync)

- **Playlist Sync (two-way)** — `ymc sync push` applies local membership add/remove against a stored pull baseline; default abort on conflict with `--on-conflict remote|local`

## Shipped (download manager UI)

- **Download manager UI** — Persisted multi-job queue (`download-queue.json`), Ink `Ctrl+Shift+D` manager with reorder/cancel, Shift+D enqueues

## Shipped (0.3.16)

- **Playlist Sync (push)** — `ymc sync push` with baseline diffs and conflict strategies (folded into 0.3.16 release notes)
- **Download manager UI** — Same as above; shipped in 0.3.16 on npm/GitHub Releases

## Shipped (0.3.17–0.3.19)

- **Queue export** — `ymc queue export` writes the persisted queue
- **Playlist stats** — track-browser stats while browsing a playlist
- **Radio station history** — recent tune-ins in the Ink radio list and `radio-station-history.json`
- **CLI pipe mode (play)** — `ymc play --stdin` reads YouTube targets from stdin
- **Stats recap** — share clipboard, MusicBrainz genres, radio/live tune-ins, and `ymc recap` HTML

## Shipped (session resume)

- **Resume playback position** — Restored YouTube sessions start at the `player-state.json` offset in the Ink TUI, Win32 immersive mode, and headless `--continue`. Offsets at or below 3s, and the last 10s when duration is known, start from the beginning. Live and radio streams stay URL-only. A per-track position map is still later.

## Shipped (0.4.0 daily driver)

- **Interactive seek** — `Shift+Left` / `Shift+Right` seek ±10s in Ink (including mini player), immersive, and MPRIS
- **Windows media keys** — Play/pause, next, and previous via existing Win32 FFI in Ink and immersive
- **Queue import & snapshots** — `ymc queue import` and `ymc queue snapshot save|list|load`
- **Album art** — Now-playing thumbnail blocks in Ink and immersive, with text fallback and a Show Album Art setting
- **Immersive lyrics** — `y` overlay using LyricsService with line-level sync

## Shipped (CLI stdin + radio Recents)

- **`ymc download --stdin`** — Headless downloads from stdin (video ids, YouTube URLs, saved playlist ids; `#` comments ignored)
- **Radio Recents** — Station history in immersive radio overlay and the web Live view; plays from Ink, immersive, and web record `radio-station-history.json`

## Shipped (post-0.4.0)

- **FLAC & OGG downloads** — `downloadFormat` accepts `flac` (lossless re-encode, embedded cover) and `ogg` (Vorbis, `METADATA_BLOCK_PICTURE` cover) alongside `mp3`/`m4a`; default stays `mp3`. Settings (Ink + immersive) cycle all four, queued jobs snapshot their format, and the downloads index / local playback resolve any downloaded format. FLAC does not raise the lossy YouTube Music source quality — see `docs/configuration.md`.
- **Live stream recording** — Record live catalog streams, radio URLs, and YouTube live/watch URLs to file via yt-dlp (`ymc record <id|url> [--duration N] [--output-dir path]`, Ink Live Streams and Radio `Ctrl+Shift+R`, immersive `Ctrl+R`, web Live record button) with a `⏺ REC` indicator; files land in `recordingDirectory` (default `recordings/`) as `{name} [{tag}] {timestamp}.{ext}`. Optional `recordingMaxMinutes` cap (0 = unlimited) applies when `--duration` is omitted. Stopping sends SIGINT so yt-dlp finalizes the file, escalating to SIGTERM/SIGKILL; cancel discards partials. Track downloads and the download queue are untouched.

## Active focus (next)

Prioritized by ship value (revenue, retention, scripting)—not perfection. See `SUGGESTIONS.md` for the full backlog.

1. **Distribution** — AUR / Nix flake (community packaging; binaries already on Releases)
2. **Integrations** — MCP server mode, tmux status line, Windows SMTC artwork overlay (media keys already ship)
3. **1.0.0 gate** — Documented install/support matrix + stability pass (not a feature dump)

## Toward 1.0.0

Reserve a major `1.0.0` for a documented support/install matrix and a stability signal—not for the next feature drop. Until then, ship `0.4.x` feature minors after the 0.4.0 daily-driver cut.

## How to contribute

1. Pick a high-priority item from `SUGGESTIONS.md`.
2. Update this roadmap with the files you expect to touch.
3. Implement, keep README/AGENTS pointers alive, and mark the initiative shipped when it lands.
