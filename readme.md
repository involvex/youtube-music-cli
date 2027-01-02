<div align="center">

# 🎵 youtube-music-cli

A powerful Terminal User Interface (TUI) music player for YouTube Music

<p align="center">
  <img src="assets/player-preview.gif" alt="youtube-music-cli terminal preview" width="800">
</p>

[![npm version](https://img.shields.io/npm/v/@involvex/youtube-music-cli.svg)](https://www.npmjs.com/package/@involvex/youtube-music-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[Features](#features) • [Installation](#installation) • [Usage](#usage) • [Plugins](#plugins) • [Documentation](https://involvex.github.io/youtube-music-cli)

</div>

---

## Promo video

<p align="center">
  <a href="assets/ymc-promo-16x9.mp4">
    <img src="assets/ymc-promo-preview.webp" alt="youtube-music-cli promo video preview" width="800">
  </a>
</p>

<p align="center">
  ▶️ <strong>Watch the 22-second promo video (1080p60, with sound)</strong> — <a href="assets/ymc-promo-16x9.mp4"><code>assets/ymc-promo-16x9.mp4</code></a> (1.8 MB). The animated preview plays inline on GitHub; click it for the full video with audio.
</p>

## Features

- 🎨 **Beautiful TUI** - Rich terminal interface built with React and Ink
- 🔍 **Search** - Find songs, albums, artists, and playlists
- 📋 **Queue Management** - Build and manage your playback queue; import/export with `ymc queue` and named snapshots
- ❤️ **Favorites** - Mark tracks as favorites with `f` and view them with `Shift+F`
- 🔀 **Shuffle & Repeat** - Multiple playback modes
- 🎚️ **Volume Control** - Fine-grained volume adjustment
- 💡 **Smart Suggestions** - Discover related tracks
- 🎨 **Themes** - Dark, Light, Midnight, Matrix themes
- 🔌 **Plugin System** - Extend functionality with plugins
- ⌨️ **Keyboard-Driven** - Efficient vim-style navigation
- 🖥️ **Immersive Mode** - Fullscreen Windows TUI with audio visualizer and disco effects
- 🌐 **Web Companion** - Browser UI with synced playback controls (`--web`); included in every production build
- 🔗 **Playlist Sync** - Pull YouTube Music playlists with `ymc sync`, push local membership edits with `ymc sync push`; search and list saved playlists
- 💾 **Downloads** - Queue tracks/playlists/artists with `Shift+D` (manager: `Ctrl+Shift+D`) or `ymc download` / `ymc download --stdin` (yt-dlp resume)
- ⏺️ **Live Stream Recording** - Record live streams/radios via yt-dlp with `ymc record <id|url> [--duration N]`, `Ctrl+Shift+R` in Live Streams, or immersive `Ctrl+R`; graceful stop/finalize, files in `recordings/`
- 📊 **Listening Stats** - Press `o` for totals, top tracks/artists/genres, radio & live tune-ins, streaks; share with `S` / `E` or `ymc stats --share`; open an HTML year-in-review with `ymc recap`
- 🏷️ **Metadata Tagging** - Auto-tag title/artist/album with optional cover art
- ⚡️ **Shell Completions** - `ymc completions <bash|zsh|powershell|fish>` emits scripts you can source or save so the CLI (also available as `ymc`) tab-completes subcommands and flags

## Support the Project

If you find youtube-music-cli useful, consider supporting its development:

- ☕ [Buy Me a Coffee](https://buymeacoffee.com/involvex)
- 🪙 [PayPal](https://paypal.me/involvex)
- ⌨️ [GitHub Sponsors](https://github.com/sponsors/involvex?sponsor=1)

Your support helps keep this project alive and improving!

## Roadmap

Visit [`SUGGESTIONS.md`](SUGGESTIONS.md) for the backlog and [`docs/roadmap.md`](docs/roadmap.md) for current focus. Latest stable is **0.3.20**. Current builds add TUI/immersive seek (`Shift+←/→`), Windows media keys, `ymc queue import` and named snapshots, album art, immersive lyrics (`y`), session position resume, `ymc download --stdin`, and radio station Recents in immersive and web. Live stream recording (`ymc record`) ships in current builds.

## What's new in 0.1.0

- Bundled **web companion** (`--web` / `--web-only`) — no extra build step
- Live streams + radio, Win32 immersive, and playback reliability fixes from the 0.0.x centennial era
- Full highlight reel: [`docs/releases/v0.1.0.md`](docs/releases/v0.1.0.md)

## Prerequisites

**Required:**

- [mpv](https://mpv.io/) - Media player for audio playback
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) - YouTube audio extraction

### Installing Prerequisites

<details>
<summary><b>Windows</b></summary>

```bash
# With WinGet
winget install mpv-player.mpv
winget install yt-dlp.yt-dlp

# With Scoop
scoop install mpv yt-dlp

# With Chocolatey
choco install mpv yt-dlp
```

</details>

<details>
<summary><b>macOS</b></summary>

```bash
brew install mpv yt-dlp
```

</details>

<details>
<summary><b>Linux</b></summary>

```bash
# Ubuntu/Debian
sudo apt install mpv
pip install yt-dlp

# Arch Linux
sudo pacman -S mpv yt-dlp

# Fedora
sudo dnf install mpv yt-dlp
```

</details>

## Installation

### Install Script (standalone binary — no Node/Bun required)

Downloads the latest GitHub Release binary into `~/.local/bin` (Windows: `%USERPROFILE%\.local\bin`). Falls back to bun/npm if the download fails. Use `--from-npm` to skip the binary and install from the registry.

```bash
curl -fsSL https://raw.githubusercontent.com/involvex/youtube-music-cli/main/scripts/install.sh | bash
```

```powershell
iwr https://raw.githubusercontent.com/involvex/youtube-music-cli/main/scripts/install.ps1 | iex
```

### GitHub Releases

Manual download: https://github.com/involvex/youtube-music-cli/releases

Release assets (prefer the platform-specific name; install scripts fall back to legacy names):

| Platform            | Asset                                                                 |
| ------------------- | --------------------------------------------------------------------- |
| Windows x64         | `youtube-music-cli-windows-x64.exe` (legacy: `youtube-music-cli.exe`) |
| Linux x64           | `youtube-music-cli-linux-x64` (legacy: `youtube-music-cli`)           |
| Linux ARM64         | `youtube-music-cli-linux-arm64` (Raspberry Pi 64-bit / Graviton)      |
| macOS Apple Silicon | `youtube-music-cli-darwin-arm64`                                      |
| macOS Intel         | `youtube-music-cli-darwin-x64`                                        |

Raspberry Pi (64-bit OS only): use the install script or `youtube-music-cli-linux-arm64`, then `ymc --web-only --host 0.0.0.0` (still needs `mpv` / `yt-dlp` on the Pi). 32-bit Raspberry Pi OS is not supported.

Immersive Win32 build (`ymc-win32.exe`) is separate (`bun run build:win32`) and is not the default install-script binary.

> **Note for Linux packagers:** The compiled binaries are produced by `bun build --compile` and **must not be stripped** (e.g., `strip`, `dh_strip`, pacman's automatic stripping). The `strip` command removes embedded JS/TS code, not just debug symbols, causing the binary to fall back to the raw Bun runtime. For Arch Linux, use `options=('!strip')` in your `PKGBUILD`. For Nix, use `stdenvNoCC.mkDerivation` or set `dontStrip = true`. For dpkg/RPM, exclude the binary from the strip phase. The npm package (`@involvex/youtube-music-cli`) does not have this limitation.

### Package managers (bun / npm)

```bash
bun install -g @involvex/youtube-music-cli
# or
npm install -g @involvex/youtube-music-cli
```

### Homebrew

```bash
brew tap involvex/youtube-music-cli https://github.com/involvex/youtube-music-cli.git
brew install youtube-music-cli
```

### WinGet (Windows)

Officially available in the [WinGet Community Repository](https://github.com/microsoft/winget-pkgs) as `Involvex.YoutubeMusicCli` — the recommended way to install on Windows:

```powershell
winget install Involvex.YoutubeMusicCli
```

Update later with:

```powershell
winget upgrade Involvex.YoutubeMusicCli
```

You still need **mpv** and **yt-dlp** on your `PATH` (see [Installing Prerequisites](#installing-prerequisites)). Source manifests are maintained under `packaging/winget/` in this repository.

### Scoop (Windows)

```powershell
scoop bucket add ymc https://github.com/involvex/scoop-ymc
scoop install youtube-music-cli
```

This installs both `youtube-music-cli` and `ymc` commands.

### From Source

```bash
git clone https://github.com/involvex/youtube-music-cli.git
cd youtube-music-cli

# With bun (recommended for development)
bun install
bun run build
bun link

# With npm
npm install
npm run build
npm link
```

## Usage

### Interactive Mode

Launch the TUI:

```bash
youtube-music-cli
```

### CLI Commands

```bash
# Play a specific track
youtube-music-cli play <video-id|youtube-url>

# Search for music
youtube-music-cli search "artist or song name"

# Play a playlist
youtube-music-cli playlist <playlist-id>

# Get suggestions based on current track
youtube-music-cli suggestions

# Playback control
youtube-music-cli pause
youtube-music-cli resume
youtube-music-cli skip
youtube-music-cli back

# Pull a YouTube Music playlist into local config
ymc sync <playlist-id|ytm-url>

# Push local membership edits back to YouTube Music
ymc sync push <playlist-id>
ymc sync push <playlist-id> --on-conflict local

# Search your synced playlists
ymc sync search "query"

# List your synced playlists
ymc sync list

# Download tracks from stdin (one id, URL, or playlist id per line)
ymc download --stdin < tracks.txt

# Record a live stream (built-in id, radio/HLS URL, or YouTube live URL)
ymc record list
ymc record soma-groove --duration 300   # Ctrl+C stops + saves anytime

# Export, import, and snapshot the persisted queue
ymc queue export json queue.json
ymc queue import queue.json
ymc queue snapshot save evening
ymc queue snapshot list
ymc queue snapshot load evening
```

### Authentication

Authenticate with your YouTube Music account to access personalized features (library, playlists, and ad-free playback for Premium users) via the OAuth2 Device Flow or cookie-based auth:

```bash
# Sign in (displays device code and verification URL)
ymc login

# Sign in with a cookies.txt file (useful if OAuth2 is blocked)
ymc login --cookies-file "/path/to/cookies.txt"

# Sign in by extracting cookies from a browser
ymc login --cookies-from-browser edge

# Check current account status
ymc whoami

# Sign out and remove stored credentials
ymc logout
```

**Cookie-based auth** is a fallback for when OAuth2 Device Flow is blocked by YouTube. You can either pass a `cookies.txt` file exported from your browser, or let the CLI extract cookies automatically from Chrome, Edge, Brave, or Firefox. On Windows, browser cookie extraction uses a Python fallback because browsers lock the SQLite database; if you hit that limitation, use `--cookies-file` instead (export from `edge://settings/cookies` or a browser extension).

**Security & Credential Storage:**

- Credentials are stored securely in `~/.youtube-music-cli/credentials.json` with strict file permissions (`0600` on Unix-like systems) so only the owner can read/write them.
- You can also navigate to the **Account** section in the settings view (`Settings → Account`) inside the TUI or immersive mode to view status or sign out.

Launch a fullscreen visual player with real playback, queue controls, and audio visualization. Requires `mpv` and `yt-dlp` (same as normal playback).

```bash
# Standard immersive mode
youtube-music-cli --win32

# Search and play immediately
youtube-music-cli --win32 --search "artist song"

# With disco mode enabled
DISCO_MODE=true youtube-music-cli --win32

# Standalone Windows binary (Bun compile)
bun run build:win32
dist/ymc-win32.exe
```

### Web Companion UI

Every production build (`bun run build`) includes the browser companion at `dist/web/`. No separate `build:web` step is required for users.

```bash
# TUI + web UI (default http://0.0.0.0:3000 → open http://localhost:3000)
youtube-music-cli --web

# Web UI only (no terminal interface)
youtube-music-cli --web-only

# Custom host/port and optional auth token
youtube-music-cli --web --host 127.0.0.1 --port 8080 --web-auth secret
```

Open the printed URL in a browser for synced playback controls, queue, search, volume, shuffle/repeat/autoplay, and dark/light theme. State stays in sync with the CLI over WebSocket (`/ws`).

**Hotkeys in Immersive Mode:**

| Key                   | Action                                       |
| --------------------- | -------------------------------------------- |
| `/` or `S`            | Open search overlay                          |
| `Tab`                 | Cycle search type (query view)               |
| `Ctrl+A`              | Edit artist filter                           |
| `Ctrl+L`              | Edit album filter                            |
| `=` / `+`             | Volume up (+5%, player view)                 |
| `-`                   | Volume down (-5%, player view)               |
| `+`                   | Increase search result limit (query view)    |
| `-`                   | Decrease search result limit (query view)    |
| `Shift+D`             | Download selected search result              |
| `Space`               | Play / Pause                                 |
| `F`                   | Toggle favorite (current track or search)    |
| `L`                   | Library menu (playlists, favorites)          |
| `P`                   | Open saved playlist picker                   |
| `E`                   | Play all favorites                           |
| `Shift+S`             | Toggle shuffle                               |
| `R`                   | Cycle repeat (off → all → one)               |
| `,`                   | Open settings overlay (Ctrl+, on WT also)    |
| `M`                   | Create mix from search result (results view) |
| `D`                   | Toggle disco mode                            |
| `↑` / `↓`             | Navigate lists (overlays)                    |
| `←` / `→`             | Previous / Next track                        |
| `Shift+←` / `Shift+→` | Seek backward / forward 10s                  |
| `Y`                   | Lyrics overlay                               |
| `Enter`               | Select / play (overlays)                     |
| `Esc`                 | Back / close overlay                         |
| `Q`                   | Quit immersive mode                          |
| `Ctrl+C`              | Force quit                                   |

The footer shows shuffle/repeat/disco status on one line and prioritized shortcuts on the next. Random favorite is available from the library menu (`L`). Right-click the system tray icon for **Settings** or **Exit** (uses `assets/icon.ico`).

Windows media keys (play/pause, next, previous) work in Ink and immersive mode when Bun can register global hotkeys. MPRIS covers the same actions on Linux, including seek.

**Troubleshooting immersive playback**

- **Track info shows but time does not move / no audio:** Press `Space` to resume. Immersive auto-starts the last session; if mpv was paused externally (screen share, focus loss), the UI now syncs to `PAUSED` — press `Space` again.
- **Screen sharing (Discord, Teams, OBS):** Remote viewers often do not hear your PC audio unless you enable “share computer sound” / system audio capture. That is a Windows capture limitation, not the player routing audio only to you.
- **Requires Bun for Win32 native features:** Global hotkeys and native console title use `@bun-win32/*` via Bun. Run with `bun run dev:win32` or the compiled `ymc-win32.exe` binary.

### Shell completions

Generate shell completion helpers through the lightweight `ymc` alias that ships with the CLI. Run `ymc completions <bash|zsh|powershell|fish>` to print the completion script for your shell, then source it or persist it in your profile:

```bash
# Bash
source <(ymc completions bash)
ymc completions bash >> ~/.bash_completion

# Zsh
source <(ymc completions zsh)

# PowerShell
ymc completions powershell | Out-File -Encoding utf8 $PROFILE
Invoke-Expression (ymc completions powershell)

# Fish
ymc completions fish > ~/.config/fish/completions/ymc.fish
```

If you installed the CLI globally with an alias or script name, make sure `ymc` points at the same binary before generating completions so that the script matches your install path.

### Options

| Flag         | Short | Description                                  |
| ------------ | ----- | -------------------------------------------- |
| `--theme`    | `-t`  | Theme: `dark`, `light`, `midnight`, `matrix` |
| `--volume`   | `-v`  | Initial volume (0-100)                       |
| `--shuffle`  | `-s`  | Enable shuffle mode                          |
| `--repeat`   | `-r`  | Repeat mode: `off`, `all`, `one`             |
| `--headless` |       | Run without TUI                              |
| `--web`      |       | Enable web companion UI (bundled in build)   |
| `--web-only` |       | Web UI only (no TUI)                         |
| `--host`     |       | Web server host (default: `0.0.0.0`)         |
| `--port`     |       | Web server port (default: `3000`)            |
| `--web-auth` |       | Optional auth token for the web server       |
| `--win32`    |       | Immersive fullscreen mode (Windows only)     |
| `--help`     | `-h`  | Show help                                    |

### Examples

```bash
# Launch with matrix theme at 80% volume
youtube-music-cli --theme=matrix --volume=80

# Search and play in headless mode
youtube-music-cli search "lofi beats" --headless

# Play with shuffle enabled
youtube-music-cli play dQw4w9WgXcQ --shuffle
```

## Keyboard Shortcuts

### Global

| Key       | Action          |
| --------- | --------------- |
| `?`       | Show help       |
| `/`       | Search          |
| `p`       | Plugins manager |
| `Shift+F` | Favorites view  |
| `o`       | Listening stats |
| `g`       | Suggestions     |
| `,`       | Settings        |
| `Esc`     | Go back         |
| `q`       | Quit            |

### Playback

| Key       | Action            |
| --------- | ----------------- |
| `Space`   | Play / Pause      |
| `n` / `→` | Next track        |
| `b` / `←` | Previous track    |
| `Shift+→` | Seek forward 10s  |
| `Shift+←` | Seek backward 10s |
| `=`       | Volume up         |
| `-`       | Volume down       |
| `f`       | Toggle favorite   |
| `s`       | Toggle shuffle    |
| `r`       | Cycle repeat mode |

### Navigation

| Key       | Action    |
| --------- | --------- |
| `↑` / `k` | Move up   |
| `↓` / `j` | Move down |
| `Enter`   | Select    |
| `Esc`     | Back      |

### Downloads

| Key       | Action                                                  |
| --------- | ------------------------------------------------------- |
| `Shift+D` | Download selected song/artist/playlist or playlist view |

## Plugins

Extend youtube-music-cli with plugins!

### Managing Plugins

**TUI Mode:** Press `p` to open the plugins manager.

**CLI Mode:**

```bash
# List installed plugins
youtube-music-cli plugins list

# Install from default repository
youtube-music-cli plugins install adblock

# Install from GitHub URL
youtube-music-cli plugins install https://github.com/user/my-plugin

# Enable/disable
youtube-music-cli plugins enable my-plugin
youtube-music-cli plugins disable my-plugin

# Update
youtube-music-cli plugins update my-plugin

# Remove
youtube-music-cli plugins remove my-plugin
```

### Available Plugins

| Plugin          | Description                             |
| --------------- | --------------------------------------- |
| `adblock`       | Block ads and sponsored content         |
| `lyrics`        | Display synchronized lyrics             |
| `scrobbler`     | Scrobble to Last.fm                     |
| `discord-rpc`   | Discord Rich Presence integration       |
| `notifications` | Desktop notifications for track changes |

### Developing Plugins

See [Plugin Development Guide](docs/PLUGIN_DEVELOPMENT.md) and [Plugin API Reference](docs/PLUGIN_API.md).

```bash
# Start from a template
cp -r templates/plugin-basic my-plugin
cd my-plugin

# Edit plugin.json and index.ts
# Install for testing
youtube-music-cli plugins install /path/to/my-plugin
```

## Configuration

Config is stored in `~/.youtube-music-cli/config.json`:

```json
{
  "theme": "dark",
  "volume": 70,
  "shuffle": false,
  "repeat": "off",
  "streamQuality": "high",
  "downloadsEnabled": false,
  "downloadDirectory": "D:/Music/youtube-music-cli",
  "downloadFormat": "mp3",
  "recordingsEnabled": true,
  "recordingDirectory": "D:/Music/youtube-music-cli/recordings"
}
```

### Stream Quality

| Quality  | Description             |
| -------- | ----------------------- |
| `low`    | 64kbps - Save bandwidth |
| `medium` | 128kbps - Balanced      |
| `high`   | 256kbps+ - Best quality |

### Download Settings

- Enable/disable downloads in **Settings** (`,`).
- Set your download directory in **Settings → Download Folder**.
- Choose format in **Settings → Download Format** (`mp3` or `m4a`).
- Download from the TUI with `Shift+D` (press again to cancel), or headless with `ymc download <track-id|url|playlist-id>` or `ymc download --stdin` (one target per line).
- Interrupted yt-dlp downloads keep the partial `.source` file and resume on the next attempt; stream/mpv fallbacks restart from scratch.
- Downloads are saved as:
  - `<downloadDirectory>/<artist>/<album>/<title> [<videoId>].mp3` (or `.m4a`)
- MP3/M4A files are tagged with metadata (`title`, `artist`, `album`) and include cover art when available.
- When a track is available on disk, playback prefers the local file (`preferLocalPlayback`, default `true`; Settings toggle). An index is kept at `~/.youtube-music-cli/downloads-index.json`. Legacy title-only filenames are still detected.

### Live Stream Recording

- Record a built-in live stream, radio/HLS URL, or YouTube live/watch URL headless with `ymc record <id|url> [--duration <seconds>] [--output-dir <path>]` (Ctrl+C stop + save, twice to discard), in the Ink Live Streams view with `Ctrl+Shift+R`, or in immersive mode with `Ctrl+R`. A `⏺ REC` indicator with elapsed time shows while recording.
- Recordings are saved by yt-dlp to `recordingDirectory` (default `~/.youtube-music-cli/recordings`) as `{name} [{tag}] {timestamp}.{ext}`; the extension matches the stream. Stopping gracefully finalizes the file (`.part` leftovers are salvaged), while cancel discards the capture. Track downloads and the download queue are not affected.

### mpv Extra Args

YMC already launches mpv with `--no-video`, `--force-window=no`, and `--speed` matching the player. If your `mpv.conf` still interferes (or you need flags like `--no-config`), set **Settings → mpv Extra Args** or `"mpvExtraArgs"` in `~/.youtube-music-cli/config.json`.

Example:

```json
"mpvExtraArgs": "--no-config"
```

Args apply on the next track spawn. Conflicting flags (especially a second `--af=`) can break playback. `--input-ipc-server` and disabling idle are stripped so IPC keeps working.

## Troubleshooting

### mpv not found

Ensure mpv is installed and in your PATH:

```bash
mpv --version
```

On startup, the CLI now checks for `mpv` and `yt-dlp`. In interactive terminals it can prompt to run an install command automatically (with explicit confirmation first).

### No audio

1. Check volume isn't muted (`=` to increase)
2. Verify yt-dlp is working: `yt-dlp --version`
3. Try a different track

### TUI rendering issues

If rendering looks wrong, try resizing your terminal window or restarting the app.

### Plugin not loading

1. Check `plugin.json` syntax is valid
2. Verify the plugin is enabled: `youtube-music-cli plugins list`
3. Check logs for errors

## Contributing

Contributions are welcome!

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes
4. Run tests: `bun run test`
5. Commit: `git commit -m 'feat: add my feature'`
6. Push: `git push origin feature/my-feature`
7. Open a Pull Request

### Development

```bash
# Install dependencies
bun install

# Run in development mode
bun run dev

# Build
bun run build

# Lint and format (bun fmt — see bunfig.toml [fmt])
bun run lint:fix
bun run format

# Type check
bun run typecheck
```

## Tech Stack

- **Runtime:** Node.js 18+ / [Bun](https://bun.sh/)
- **UI Framework:** [Ink](https://github.com/vadimdemedes/ink) (React for CLI)
- **Language:** TypeScript
- **Formatting:** `bun fmt` (`bunfig.toml`)
- **Audio:** mpv + yt-dlp
- **API:** YouTube Music Innertube API

## License

MIT © [Involvex](https://github.com/involvex)

---

<div align="center">

**[Documentation](https://involvex.github.io/youtube-music-cli)** • **[Report Bug](https://github.com/involvex/youtube-music-cli/issues)** • **[Request Feature](https://github.com/involvex/youtube-music-cli/issues)**

Made with ❤️ for music lovers

</div>
