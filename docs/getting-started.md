---
layout: default
title: Getting Started
---

# Getting Started

This guide will help you install and start using youtube-music-cli.

## Prerequisites

Before installing youtube-music-cli, you need to install:

### mpv (Required)

mpv is the media player used for audio playback.

**Windows:**

```bash
# WinGet
winget install mpv-player.mpv

# Scoop
scoop install mpv

# Chocolatey
choco install mpv
```

**macOS:**

```bash
brew install mpv
```

**Linux:**

```bash
# Ubuntu/Debian
sudo apt install mpv

# Arch
sudo pacman -S mpv

# Fedora
sudo dnf install mpv
```

### yt-dlp (Required)

yt-dlp extracts audio streams from YouTube.

**Windows:**

```bash
winget install yt-dlp.yt-dlp
# or
scoop install yt-dlp
# or
choco install yt-dlp
```

**macOS:**

```bash
brew install yt-dlp
```

**Linux:**

```bash
pip install yt-dlp
# or
sudo apt install yt-dlp
```

## Installation

### Node.js (Recommended)

Requires [Node.js](https://nodejs.org) 18+ installed.

```bash
npm install -g @involvex/youtube-music-cli
```

### Bun

```bash
bun install -g @involvex/youtube-music-cli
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

Source manifests live in this repo under `packaging/winget/`. You still need **mpv** and **yt-dlp** on your `PATH` (see [prerequisites](#prerequisites)).

### Scoop (Windows)

```powershell
scoop bucket add ymc https://github.com/involvex/scoop-ymc
scoop install youtube-music-cli
```

This installs both `youtube-music-cli` and `ymc` commands.

### GitHub Releases

```bash
https://github.com/involvex/youtube-music-cli/releases
```

Raspberry Pi (64-bit OS only): download `youtube-music-cli-linux-arm64`, or use the install script below.

### Install Script (bash)

```bash
curl -fssl https://raw.githubusercontent.com/involvex/youtube-music-cli/main/scripts/install.sh | bash
```

### Install Script (PowerShell)

```powershell
iwr https://raw.githubusercontent.com/involvex/youtube-music-cli/main/scripts/install.ps1 | iex
```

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

## First Run

Launch the TUI:

```bash
youtube-music-cli
```

<p align="center">
  <img src="{{ '/assets/player-preview.gif' | relative_url }}" alt="youtube-music-cli terminal preview" width="800">
</p>

You should see the main player interface. Press `?` for help or `/` to search.

## Basic Usage

### Search for Music

1. Press `/` to open search
2. Type your query
3. Press `Enter` to search
4. Use `↑`/`↓` to navigate results
5. Press `Enter` to play

### Playback Controls

- `Space` - Play/Pause
- `n` or `→` - Next track
- `b` or `←` - Previous track
- `=` - Volume up
- `-` - Volume down

### Navigation

- `?` - Help screen
- `,` - Settings
- `p` - Plugins
- `g` - Suggestions
- `Esc` - Go back
- `q` - Quit

## CLI Commands

You can also use youtube-music-cli from the command line:

```bash
# Search
youtube-music-cli search "lofi beats"

# Play a specific video
youtube-music-cli play dQw4w9WgXcQ

# Play a playlist
youtube-music-cli playlist <playlist-id>

# Pull a YouTube Music playlist, then push local membership edits
ymc sync <playlist-id|ytm-url>
ymc sync push <playlist-id>

# Headless mode (no TUI)
youtube-music-cli search "music" --headless
```

## Authentication

Sign in to access your library, playlists, and ad-free playback:

```bash
ymc login
```

If OAuth2 is blocked, use cookie-based auth:

```bash
ymc login --cookies-file "/path/to/cookies.txt"
ymc login --cookies-from-browser edge
```

See [Configuration](./configuration) for details.

## Next Steps

- [Configure your settings](./configuration)
- [Learn all keyboard shortcuts](./keyboard-shortcuts)
- [Install plugins](./PLUGIN_DEVELOPMENT)
