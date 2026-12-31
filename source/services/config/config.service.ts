import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import {
  copyFile,
  mkdir,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import { BUILTIN_THEMES, DEFAULT_THEME } from "../../config/themes.config.ts";
import type { Config } from "../../types/config.types.ts";
import {
  DEFAULT_DOWNLOAD_FORMAT,
  DEFAULT_RECORDING_MAX_MINUTES,
  normalizeDownloadFormat,
  normalizeRecordingMaxMinutes,
} from "../../types/config.types.ts";
import type { Theme } from "../../types/theme.types.ts";
// Configuration management service
import { CONFIG_DIR, CONFIG_FILE } from "../../utils/constants.ts";
import { formatError } from "../../utils/error.ts";
import { refreshKeybindings } from "../../utils/keybinding-resolver.ts";
import {
  DEFAULT_WEB_HOST,
  DEFAULT_WEB_PORT,
  defaultWebAllowedOrigins,
} from "../web/web-config-policy.ts";

const MAX_BACKUPS = 5;
const BACKUP_PREFIX = "config.json.bak.";
const CONFIG_FILE_MODE = 0o600;

let configPathOverride: string | null = null;

class ConfigService {
  private configPath: string;
  private configDir: string;
  private config: Config;
  private saveLock = Promise.resolve();
  private lastSaveError: Error | null = null;
  private legacyFavoriteIds: string[] = [];

  constructor(configPath = configPathOverride ?? CONFIG_FILE) {
    this.configPath = configPath;
    this.configDir = path.dirname(configPath);
    this.config = this.load() || this.getDefaultConfig();
    if (this.legacyFavoriteIds.length > 0) {
      void this.saveAsync();
    }
  }

  getDefaultConfig(): Config {
    return {
      theme: "dark",
      volume: 70,
      keybindings: {},
      playlists: [],
      history: [],
      searchHistory: [],
      repeat: "off",
      shuffle: false,
      customTheme: undefined,
      streamQuality: "high",
      audioNormalization: false,
      notifications: false,
      discordRichPresence: false,
      downloadsEnabled: false,
      downloadDirectory: path.join(CONFIG_DIR, "downloads"),
      downloadFormat: DEFAULT_DOWNLOAD_FORMAT,
      recordingsEnabled: true,
      recordingDirectory: path.join(CONFIG_DIR, "recordings"),
      recordingMaxMinutes: DEFAULT_RECORDING_MAX_MINUTES,
      preferLocalPlayback: true,
      showNetworkStatus: true,
      showAlbumArt: true,
      smartPlaylistsRefreshOnLaunch: false,
      subtitlesEnabled: false,
      webServer: {
        enabled: false,
        host: DEFAULT_WEB_HOST,
        port: DEFAULT_WEB_PORT,
        enableCors: true,
        allowedOrigins: defaultWebAllowedOrigins(DEFAULT_WEB_PORT),
        auth: {
          enabled: false,
        },
      },
      gaplessPlayback: true,
      crossfadeDuration: 0,
      volumeFadeDuration: 0,
      equalizerPreset: "flat",
      maxHistoryEntries: 0,
      cacheTtlMinutes: 5,
      cacheMaxEntries: 100,
    };
  }

  /** Persisted configs predate FLAC/OGG; unknown values fall back to `mp3`. */
  private withValidDownloadFormat(config: Config): Config {
    config.downloadFormat = normalizeDownloadFormat(config.downloadFormat);
    config.recordingMaxMinutes = normalizeRecordingMaxMinutes(
      config.recordingMaxMinutes,
    );
    return config;
  }

  load(): Config | null {
    try {
      if (!existsSync(this.configPath)) {
        return null;
      }

      const data = readFileSync(this.configPath, "utf-8");
      const parsed = JSON.parse(data) as Record<string, unknown>;

      if (Array.isArray(parsed["favorites"])) {
        this.legacyFavoriteIds = parsed["favorites"].filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        );
        delete parsed["favorites"];
      }

      // Pre-0.3.7 default (2000) capped Listening Stats at exactly 2000 plays.
      if (parsed["maxHistoryEntries"] === 2000) {
        parsed["maxHistoryEntries"] = 0;
      }

      return this.withValidDownloadFormat({
        ...this.getDefaultConfig(),
        ...(parsed as unknown as Config),
      });
    } catch (error) {
      console.error(
        "Failed to load config, attempting recovery:",
        formatError(error),
      );
      const recovered = this.tryRecoverFromBackup();
      if (recovered) {
        console.log("Successfully recovered config from backup");
        return recovered;
      }
      return null;
    }
  }

  private tryRecoverFromBackup(): Config | null {
    try {
      if (!existsSync(this.configDir)) return null;

      const files = readdirSync(this.configDir)
        .filter(f => f.startsWith(BACKUP_PREFIX))
        .map(f => ({
          file: f,
          time: statSync(path.join(this.configDir, f)).mtimeMs,
        }))
        .sort((a, b) => b.time - a.time);

      for (const { file } of files) {
        try {
          const backupPath = path.join(this.configDir, file);
          const data = readFileSync(backupPath, "utf-8");
          const parsed = JSON.parse(data) as Record<string, unknown>;

          if (Array.isArray(parsed["favorites"])) {
            this.legacyFavoriteIds = parsed["favorites"].filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            );
            delete parsed["favorites"];
          }

          console.log(`Recovered config from backup: ${file}`);
          return this.withValidDownloadFormat({
            ...this.getDefaultConfig(),
            ...(parsed as unknown as Config),
          });
        } catch {
          continue;
        }
      }
    } catch {
      // Ignore recovery errors
    }
    return null;
  }

  private async createBackup(): Promise<void> {
    if (!existsSync(this.configPath)) return;

    try {
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupName = `${BACKUP_PREFIX}${timestamp}`;
      const backupPath = path.join(this.configDir, backupName);
      await copyFile(this.configPath, backupPath);

      // Clean old backups
      await this.cleanOldBackups();
    } catch {
      // Ignore backup errors - not critical
    }
  }

  private async cleanOldBackups(): Promise<void> {
    try {
      const files = await readdir(this.configDir);
      const backups = files
        .filter(f => f.startsWith(BACKUP_PREFIX))
        .map(async f => ({
          file: f,
          time: (await statSync(path.join(this.configDir, f))).mtimeMs,
        }));

      const resolved = await Promise.all(backups);
      resolved.sort((a, b) => b.time - a.time);

      for (const backup of resolved.slice(MAX_BACKUPS)) {
        try {
          await unlink(path.join(this.configDir, backup.file));
        } catch {
          // Ignore
        }
      }
    } catch {
      // Ignore
    }
  }

  consumeLegacyFavoriteIds(): string[] {
    const ids = [...this.legacyFavoriteIds];
    this.legacyFavoriteIds = [];
    return ids;
  }

  save(): void {
    void this.saveAsync();
  }

  /**
   * Wait for the in-flight async save chain to finish.
   * Throws if the latest save failed (so CLI can exit non-zero).
   */
  async flush(): Promise<void> {
    await this.saveLock;
    if (this.lastSaveError) {
      const error = this.lastSaveError;
      this.lastSaveError = null;
      throw error;
    }
  }

  private async saveAsync(): Promise<void> {
    const currentLock = this.saveLock;
    let releaseLock: () => void = () => {};
    const newLock = new Promise<void>(resolve => {
      releaseLock = resolve;
    });
    this.saveLock = newLock;

    await currentLock.catch(() => {});

    try {
      if (!existsSync(this.configDir)) {
        await mkdir(this.configDir, { recursive: true });
      }

      // Create backup before writing
      await this.createBackup();

      const tempFile = `${this.configPath}.tmp`;
      // Config holds API keys and tokens: keep it owner-only
      await writeFile(tempFile, JSON.stringify(this.config, null, 2), {
        encoding: "utf8",
        mode: CONFIG_FILE_MODE,
      });

      // Atomic rename - works on Windows since Node 10+
      // On Windows, if target exists and is locked, remove first then rename
      let attempts = 0;
      const maxAttempts = 3;
      while (true) {
        try {
          await rename(tempFile, this.configPath);
          break;
        } catch (error: unknown) {
          const err = error as NodeJS.ErrnoException;
          attempts++;
          if (attempts >= maxAttempts || !isRetryableError(err)) {
            throw error;
          }
          // On retry, try removing target first (Windows file locking)
          try {
            if (existsSync(this.configPath)) {
              await unlink(this.configPath);
            }
          } catch {
            // Ignore unlink errors during retry
          }
          // Wait before retry
          await new Promise(resolve => setTimeout(resolve, 50 * attempts));
        }
      }
      this.lastSaveError = null;
    } catch (error) {
      this.lastSaveError =
        error instanceof Error ? error : new Error(formatError(error));
      console.error("Failed to save config:", formatError(error));
    } finally {
      releaseLock();
    }
  }

  get<K extends keyof Config>(key: K): Config[K] {
    return this.config[key];
  }

  set<K extends keyof Config>(key: K, value: Config[K]): void {
    this.config[key] = value;
    this.save();
  }

  setSync<K extends keyof Config>(key: K, value: Config[K]): void {
    this.config[key] = value;
    // Write synchronously for critical operations. Separate temp file so an
    // in-flight async save() cannot have its temp file renamed away.
    const tempFile = `${this.configPath}.sync.tmp`;
    writeFileSync(tempFile, JSON.stringify(this.config, null, 2), {
      encoding: "utf8",
      mode: CONFIG_FILE_MODE,
    });

    // Atomic rename with retry on Windows
    let attempts = 0;
    const maxAttempts = 3;
    while (true) {
      try {
        renameSync(tempFile, this.configPath);
        break;
      } catch (error: unknown) {
        const err = error as NodeJS.ErrnoException;
        attempts++;
        if (attempts >= maxAttempts || !isRetryableError(err)) {
          throw error;
        }
        // On retry, try removing target first (Windows file locking)
        try {
          if (existsSync(this.configPath)) {
            unlinkSync(this.configPath);
          }
        } catch {
          // Ignore
        }
        // Small delay
        Atomics.wait(
          new Int32Array(new SharedArrayBuffer(4)),
          0,
          0,
          50 * attempts,
        );
      }
    }
  }

  updateTheme(themeName: string): void {
    this.config.theme = themeName as
      | "dark"
      | "light"
      | "midnight"
      | "matrix"
      | "dracula"
      | "nord"
      | "solarized"
      | "catppuccin"
      | "custom";
    this.save();
  }

  getTheme(): Theme {
    if (this.config.theme === "custom" && this.config.customTheme) {
      return this.config.customTheme;
    }

    const builtinTheme = BUILTIN_THEMES[this.config.theme];
    if (builtinTheme) {
      return builtinTheme;
    }
    return DEFAULT_THEME;
  }

  setCustomTheme(theme: Theme): void {
    this.config.customTheme = theme;
    this.config.theme = "custom";
    this.save();
  }

  getKeybinding(action: string): string[] | undefined {
    return this.config.keybindings[action]?.keys;
  }

  setKeybinding(action: string, keys: string[]): void {
    this.config.keybindings[action] = {
      keys,
      description: `Custom binding for ${action}`,
    };
    refreshKeybindings();
    this.save();
  }

  clearKeybinding(action: string): void {
    delete this.config.keybindings[action];
    refreshKeybindings();
    this.save();
  }

  resetKeybindingsForTests(): void {
    this.config.keybindings = {};
    refreshKeybindings();
  }

  addToHistory(trackId: string): void {
    // Add to front of history, limit to 1000
    this.config.history = [
      trackId,
      ...this.config.history.filter(id => id !== trackId),
    ].slice(0, 1000);
    this.save();
  }

  getHistory(): string[] {
    return this.config.history;
  }

  addToSearchHistory(query: string): void {
    const trimmed = query.trim();
    if (!trimmed) return;
    this.config.searchHistory = [
      trimmed,
      ...(this.config.searchHistory ?? []).filter(q => q !== trimmed),
    ].slice(0, 100);
    this.save();
  }

  getSearchHistory(): string[] {
    return this.config.searchHistory ?? [];
  }

  setBackgroundPlaybackState(state: {
    ipcPath: string;
    currentUrl: string;
  }): void {
    this.config.backgroundPlayback = {
      enabled: true,
      ipcPath: state.ipcPath,
      currentUrl: state.currentUrl,
      timestamp: new Date().toISOString(),
    };
    this.save();
  }

  getBackgroundPlaybackState():
    | { enabled: true; ipcPath: string; currentUrl: string; timestamp: string }
    | { enabled: false } {
    if (this.config.backgroundPlayback?.enabled) {
      return {
        enabled: true,
        ipcPath: this.config.backgroundPlayback.ipcPath!,
        currentUrl: this.config.backgroundPlayback.currentUrl!,
        timestamp: this.config.backgroundPlayback.timestamp!,
      };
    }
    return { enabled: false };
  }

  clearBackgroundPlaybackState(): void {
    this.config.backgroundPlayback = undefined;
    this.save();
  }

  setLastVersionCheck(timestamp: string): void {
    this.config.lastVersionCheck = timestamp;
    this.save();
  }

  getLastVersionCheck(): string | undefined {
    return this.config.lastVersionCheck;
  }

  setLLMApiKey(apiKey: string): void {
    this.config.llm = {
      ...this.config.llm,
      apiKey,
    };
    this.save();
  }

  getLLMApiKey(): string | undefined {
    return this.config.llm?.apiKey;
  }

  setLLMEnabled(enabled: boolean): void {
    this.config.llmEnabled = enabled;
    this.save();
  }

  getLLMEnabled(): boolean {
    return this.config.llmEnabled ?? false;
  }

  getLLMConfig():
    | {
        provider?:
          "gemini" | "openai" | "anthropic" | "kilo" | "opencode" | "custom";
        apiKey?: string;
        model?: string;
        temperature?: number;
        maxTokens?: number;
        maxMessagesInContext?: number;
        baseUrl?: string;
        endpoint?: string;
      }
    | undefined {
    return this.config.llm;
  }

  setLLMConfig(config: {
    provider?:
      "gemini" | "openai" | "anthropic" | "kilo" | "opencode" | "custom";
    apiKey?: string;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    maxMessagesInContext?: number;
    baseUrl?: string;
    endpoint?: string;
  }): void {
    this.config.llm = config;
    this.save();
  }

  setProxy(proxy: string | undefined): void {
    this.config.proxy = proxy;
    this.save();
  }

  getProxy(): string | undefined {
    return this.config.proxy;
  }
}

// Check if error is retryable (file locking issues on Windows)
function isRetryableError(err: NodeJS.ErrnoException): boolean {
  return err.code === "EPERM" || err.code === "EBUSY" || err.code === "EACCES";
}

// Singleton instance
let configServiceInstance: ConfigService | null = null;

export function getConfigService(): ConfigService {
  if (!configServiceInstance) {
    configServiceInstance = new ConfigService();
  }

  return configServiceInstance;
}

export function resetConfigServiceForTests(): void {
  configServiceInstance = null;
}

export function setConfigPathForTests(filePath: string | null): void {
  configPathOverride = filePath;
  configServiceInstance = null;
}
