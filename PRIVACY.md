# Privacy Policy

This policy describes how `youtube-music-cli` (`@involvex/youtube-music-cli`,
published by `involvex`) handles data. It was written against the actual
behavior of the code in this repository.

## Summary

- The app is local-first: settings, history, playlists, downloads, and
  credentials are stored on your device.
- `involvex` operates **no servers** for this app, collects **no telemetry**,
  and does **no tracking**. There is no analytics, crash-reporting, or
  advertising code in the app.
- Network requests go only to the services needed for the feature you are
  using (YouTube/YouTube Music by default, plus the optional integrations
  listed below). This policy names each of them and what is sent.

## Data stored on your device

All app data lives in one directory:

- Windows: `%USERPROFILE%\.youtube-music-cli`
- macOS/Linux: `~/.youtube-music-cli`

Notable files inside that directory:

| File or folder                                                                                                              | Contents                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config.json`                                                                                                               | Settings (theme, volume, keybindings, playback and download options), local playlists, search history, the configured cookies-file path or browser name, and — if you configure them — API keys/tokens for optional features (LLM providers, Last.fm/ListenBrainz scrobbling). |
| `credentials.json`                                                                                                          | YouTube sign-in credentials (see below). Written with restrictive file permissions (`0600`, directory `0700`) where supported.                                                                                                                                                 |
| `history.json`                                                                                                              | Local listening history: tracks you played with timestamps. Capped by the `maxHistoryEntries` setting (default `0` = unlimited). Statistics/recaps are computed locally from this file; a share image/HTML recap is generated locally and only goes where you send it.         |
| `favorites.json`, `smart-playlists.json`, `ai-playlists.json`, `radio-favorites.json`, `radio-station-history.json`         | Favorites, smart/AI playlists, and radio favorites/history.                                                                                                                                                                                                                    |
| `player-state.json`, `queue-snapshots.json`, `download-queue.json`                                                          | Persisted queue/player state and pending downloads.                                                                                                                                                                                                                            |
| `downloads/`, `recordings/`, `downloads-index.json`                                                                         | Downloaded audio, stream recordings, and the index of local downloads. Default locations; both are configurable in Settings.                                                                                                                                                   |
| `musixmatch-token.json`, `invidious-health.json`, `llm-models-cache.json`, `radio-browser-cache.json`, `artist-genres.json` | Small caches/tokens for lyrics, stream fallback, AI model lists, radio stations, and artist genres.                                                                                                                                                                            |
| `logs/debug-YYYY-MM-DD.log`                                                                                                 | Local debug log (daily rotation, old logs pruned).                                                                                                                                                                                                                             |
| `plugins/`, `plugin-permissions.json`, `backups/`                                                                           | Optional installed plugins and their data/permissions, plus local config backups.                                                                                                                                                                                              |
| `exports/`, `recap.html`                                                                                                    | Files created only when you export or generate a recap.                                                                                                                                                                                                                        |

Uninstalling the app (for example via `winget uninstall`) does **not**
delete this directory. See "Deleting your data" below.

## Sign-in and YouTube Music sync (optional)

Using the app without signing in works for search and playback. Sign-in is
only needed for account features:

- `ymc login` offers OAuth2 device-flow sign-in, sign-in with a Netscape
  `cookies.txt` file (`--cookies-file`), or import from a browser
  (`--cookies-from-browser chrome|firefox|edge|brave`). The resulting OAuth
  tokens or cookie string, sign-in time, and account name are stored in
  `credentials.json` on your device. OAuth access tokens are refreshed
  against Google as needed while the app runs.
- When signed in, the app can fetch your YouTube Music account library
  (including Liked Music and your library playlists) and can pull/push
  playlist membership changes for synced playlists (`ymc sync` / push).
  Those read/write requests go directly between your device and Google —
  not through any `involvex` server.
- Your **local** listening history (`history.json`) is **not** uploaded to
  YouTube Music by this app. It stays on your device unless you export it
  yourself or enable scrobbling (below).

For playback/downloads, yt-dlp bot-check cookies are separate from sign-in:
Settings → Cookies File / Cookies From Browser only store the file path or
browser name in `config.json`. yt-dlp/mpv read the cookies directly at
runtime; the cookie values are not copied into the app's config.

## Network requests and optional third-party services

The app contacts a third-party service only when you use the related
feature. Nothing is sent to `involvex`.

- **YouTube / YouTube Music (core):** Search, playback, playlists, and
  downloads go to YouTube via the `youtubei.js` (Innertube) client, `yt-dlp`,
  and `mpv`. Requests include your search queries, track/video IDs, and —
  if signed in — your credentials. If the primary extraction fails, the app
  falls back to public **Invidious** instances (instance discovery via
  `api.invidious.io`) and sends the video ID to the chosen instance.
- **Update check:** At most once every 24 hours the app requests
  `registry.npmjs.org/@involvex/youtube-music-cli` to check for a newer
  version. This sends no personal data beyond the standard HTTP request
  (your IP address and user agent, as with any HTTPS request).
- **Lyrics (when you open lyrics):** Musixmatch richsync first
  (`apic-desktop.musixmatch.com`), then LRCLIB (`lrclib.net`) as fallback.
  Requests contain the track title, artist, and (for LRCLIB) duration.
  The Musixmatch token is cached locally in `musixmatch-token.json`.
- **MusicBrainz (stats genres):** Artist names from your local history are
  queried against `musicbrainz.org` to enrich statistics with genres.
  Results are cached locally in `artist-genres.json`.
- **Radio Browser (when you browse radio):** Station searches go to
  `*.api.radio-browser.info`; results are cached locally.
- **AI chat/playlists (optional, off unless configured):** If you set an
  LLM provider (Gemini, OpenAI-compatible, Kilo, OpenCode, Anthropic, or a
  custom endpoint) and API key — via environment variables such as
  `GEMINI_API_KEY`/`OPENAI_API_KEY` or Settings — chat prompts, chat
  history, and tool context are sent to that provider. Keys configured in
  Settings are stored in `config.json`; chat history is also kept there.
- **Scrobbling (optional, off unless configured):** With Last.fm or
  ListenBrainz keys/tokens configured, a track is scrobbled to that service
  after more than half of it has played. Keys are stored in `config.json`.
- **Discord Rich Presence (optional, off by default):** When enabled in
  Settings, the currently playing track is shared with your local Discord
  client over its local IPC pipe. Nothing is sent to `involvex`.
- **Web companion (optional, off by default):** `--web` / `--web-only`
  starts a local web server on the host/port you choose. It serves the
  bundled UI and API from your machine; devices that can reach that port
  can use it, so only enable it on networks you trust.
- **Plugins (optional):** Plugins you install yourself run locally and may
  make their own network requests. Their data and permissions are stored
  under `plugins/` and `plugin-permissions.json`.

## Deleting your data

You can remove everything locally; no account with `involvex` exists to
delete.

1. **Sign out** — run `ymc logout`. This deletes `credentials.json`. To
   fully revoke access, also remove the app from your Google Account's
   third-party access settings.
2. **Clear listening history** — delete `history.json` in the config
   directory (or set `maxHistoryEntries` in Settings to cap future growth).
3. **Remove API keys** — edit or delete `config.json` (LLM keys, scrobbling
   keys/tokens, cookies-file/browser settings), or delete the whole config
   directory as a reset.
4. **Delete everything** — delete the entire config directory
   (`%USERPROFILE%\.youtube-music-cli` on Windows,
   `~/.youtube-music-cli` elsewhere). This removes settings, credentials,
   history, favorites/playlists, player state, caches, logs, and backups.
   Downloaded/recorded audio lives in `downloads/` and `recordings/`
   inside the same directory by default — delete those folders too. If you
   customized the download/recording directories in Settings, delete those
   folders at their configured paths as well.
5. **Cookie files** — delete any exported `cookies.txt` you created for
   sign-in or yt-dlp. Browser cookies themselves are managed by your
   browser, not by this app.

## Changes to this policy

If data handling changes, this file will be updated in the repository and
the change will be visible in the commit history.

## Contact

Questions about this policy: open an issue at
<https://github.com/involvex/youtube-music-cli/issues>.
