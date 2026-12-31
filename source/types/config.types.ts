import type { ChatMessage, LLMConfig, LLMUsage } from "./llm.types.ts";
import type { Theme } from "./theme.types.ts";
import type { WebServerConfig } from "./web.types.ts";
// Configuration type definitions
import type { Playlist } from "./youtube-music.types.ts";

export type RepeatMode = "off" | "all" | "one";
export type DownloadFormat = "mp3" | "m4a" | "flac" | "ogg";

/** Canonical cycle order for download-format settings (Settings, immersive, CLI). */
export const DOWNLOAD_FORMATS: readonly DownloadFormat[] = [
  "mp3",
  "m4a",
  "flac",
  "ogg",
];

/** Formats predating FLAC/OGG support stay the default: existing configs unchanged. */
export const DEFAULT_DOWNLOAD_FORMAT: DownloadFormat = "mp3";

export function isDownloadFormat(value: unknown): value is DownloadFormat {
  return (
    typeof value === "string" &&
    (DOWNLOAD_FORMATS as readonly string[]).includes(value)
  );
}

/** Coerce an untrusted/persisted value to a download format (fallback `mp3`). */
export function normalizeDownloadFormat(value: unknown): DownloadFormat {
  return isDownloadFormat(value) ? value : DEFAULT_DOWNLOAD_FORMAT;
}

/** Canonical cycle order for recording max-duration settings (0 = unlimited). */
export const RECORDING_MAX_MINUTES_PRESETS: readonly number[] = [
  0, 15, 30, 60, 120,
];

export const DEFAULT_RECORDING_MAX_MINUTES = 0;

/** Coerce an untrusted/persisted value to a recording cap in minutes. */
export function normalizeRecordingMaxMinutes(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_RECORDING_MAX_MINUTES;
  }
  return Math.min(Math.floor(parsed), 24 * 60);
}
export type EqualizerPreset =
  "flat" | "bass_boost" | "vocal" | "bright" | "warm";
export type CookiesFromBrowser = "chrome" | "firefox" | "edge" | "brave";

export interface KeybindingConfig {
  keys: string[];
  description: string;
}

export interface Config {
  theme:
    | "dark"
    | "light"
    | "midnight"
    | "matrix"
    | "dracula"
    | "nord"
    | "solarized"
    | "catppuccin"
    | "custom";
  volume: number;
  keybindings: Record<string, KeybindingConfig>;
  playlists: Playlist[];
  history: string[];
  searchHistory: string[];
  repeat: RepeatMode;
  shuffle: boolean;
  customTheme?: Theme;
  streamQuality?: "low" | "medium" | "high";
  audioNormalization?: boolean;
  gaplessPlayback?: boolean;
  crossfadeDuration?: number;
  volumeFadeDuration?: number;
  equalizerPreset?: EqualizerPreset;
  notifications?: boolean;
  scrobbling?: {
    lastfm?: {
      apiKey?: string;
      sessionKey?: string;
    };
    listenbrainz?: {
      token?: string;
    };
  };
  discordRichPresence?: boolean;
  proxy?: string;
  /** Netscape cookies.txt for yt-dlp (preferred over cookiesFromBrowser). */
  cookiesFile?: string;
  /** Browser profile for yt-dlp --cookies-from-browser (Edge recommended on Windows). */
  cookiesFromBrowser?: CookiesFromBrowser;
  /** Cap for persisted listening history (0 = unlimited, default). */
  maxHistoryEntries?: number;
  /** Search/suggestions API cache TTL in minutes (default 5). */
  cacheTtlMinutes?: number;
  /** Max entries per shared API cache (default 100). */
  cacheMaxEntries?: number;
  downloadsEnabled?: boolean;
  downloadDirectory?: string;
  downloadFormat?: DownloadFormat;
  /** Record live streams via yt-dlp (`ymc record`); default true. */
  recordingsEnabled?: boolean;
  /**
   * Folder for live recordings. Defaults to `<configDir>/recordings`, or
   * `<downloadDirectory>/recordings` when unset but a download folder is set.
   */
  recordingDirectory?: string;
  /**
   * Stop a live/radio recording after this many minutes (0 = unlimited).
   * Used when a recording starts without an explicit `--duration`.
   */
  recordingMaxMinutes?: number;
  /** Prefer on-disk downloads over YouTube when a local file exists (default true). */
  preferLocalPlayback?: boolean;
  /**
   * Extra mpv CLI args (space-separated, quotes supported).
   * Applied on next spawn. Advanced — conflicting flags can break playback.
   */
  mpvExtraArgs?: string;
  /** Show network status indicator in UI (default true). */
  showNetworkStatus?: boolean;
  /** Show album art in now-playing when the terminal supports color art (default true). */
  showAlbumArt?: boolean;
  /** Refresh smart playlists from history on app launch (default false). */
  smartPlaylistsRefreshOnLaunch?: boolean;
  subtitlesEnabled?: boolean;
  webServer?: WebServerConfig;
  backgroundPlayback?: {
    enabled: boolean;
    ipcPath?: string;
    currentUrl?: string;
    timestamp?: string;
  };
  lastVersionCheck?: string;
  logFilePath?: string;
  llmEnabled?: boolean;
  llm?: LLMConfig;
  llmUsage?: LLMUsage;
  llmChatHistory?: ChatMessage[];
}
