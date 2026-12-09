// Audio playback service using mpv media player with IPC control
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { connect, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";

import type {
  CookiesFromBrowser,
  EqualizerPreset,
} from "../../types/config.types.ts";
import type { StreamNowPlaying } from "../../types/radio-station.types.ts";
import { formatError, formatErrorData } from "../../utils/error.ts";
import { classifyPlayMedia } from "../../utils/local-track.ts";
import { sanitizeMpvExtraArgs } from "../../utils/mpv-extra-args.ts";
import { getConfigService } from "../config/config.service.ts";
import { logger } from "../logger/logger.service.ts";
import { parseStreamMetadata } from "../radio-stations/stream-metadata.ts";
import { isNaturalEndFileReason } from "./mpv-event-policy.ts";
import { drainMpvIpcLines } from "./mpv-ipc-buffer.ts";
import { buildLoadfileCommand } from "./resume-offset.ts";
import { appendMpvYtdlCookieArgs } from "./ytdl-cookies.ts";

export type PlayOptions = {
  volume?: number;
  /** Playback speed (default 1). Overrides mpv.conf speed at spawn. */
  speed?: number;
  audioNormalization?: boolean;
  proxy?: string;
  cookiesFile?: string;
  cookiesFromBrowser?: CookiesFromBrowser;
  gaplessPlayback?: boolean;
  crossfadeDuration?: number;
  equalizerPreset?: EqualizerPreset;
  volumeFadeDuration?: number;
  duration?: number;
  /** Extra mpv CLI args from config (parsed + denylisted). */
  mpvExtraArgs?: string;
  /** Stable id for non-YouTube streams (internet radio). */
  trackId?: string;
  /** Start offset in seconds. Omitted or 0 loads from the beginning. */
  startSeconds?: number;
};

export type MpvArgsOptions = PlayOptions & {
  volume: number;
  subtitlesEnabled?: boolean;
};

function clampPlaybackSpeed(speed: number | undefined): number {
  const value = speed ?? 1;
  return Math.max(0.25, Math.min(4.0, value));
}

export function buildMpvArgs(
  ipcPath: string,
  options: MpvArgsOptions,
): string[] {
  const gapless = options.gaplessPlayback ?? true;
  const crossfadeDuration = Math.max(0, options.crossfadeDuration ?? 0);
  const fadeDuration = Math.max(0, options.volumeFadeDuration ?? 0);
  const eqPreset = options.equalizerPreset ?? "flat";
  const speed = clampPlaybackSpeed(options.speed);
  const audioFilters: string[] = [];

  if (options.audioNormalization) {
    audioFilters.push("dynaudnorm");
  }

  // Fade-in only at spawn. Catalog/API duration often differs from the real
  // yt-dlp stream length, so afade-out here can silence audio early.
  if (fadeDuration > 0) {
    audioFilters.push(`afade=t=in:st=0:d=${fadeDuration}`);
  }

  // mpv's `acrossfade` filter needs two inputs and cannot be set globally on
  // single-track playback. Crossfade duration is reserved for future queue
  // transitions; gapless-audio handles back-to-back tracks today.

  const presetFilters = EQUALIZER_PRESET_FILTERS[eqPreset] ?? [];
  if (presetFilters.length > 0) {
    audioFilters.push(...presetFilters);
  }

  // URL is NOT passed as a CLI arg — it's sent via IPC loadfile after
  // the socket connects. This avoids a race condition where the IPC
  // handshake interferes with mpv's yt-dlp URL resolution.
  const mpvArgs = [
    "--no-video",
    "--force-window=no",
    "--no-terminal",
    `--volume=${options.volume}`,
    `--speed=${speed}`,
    "--no-audio-display",
    "--really-quiet",
    "--msg-level=all=error",
    `--input-ipc-server=${ipcPath}`,
    "--cache=yes",
    "--cache-secs=30",
    "--network-timeout=10",
    `--gapless-audio=${crossfadeDuration > 0 || gapless ? "yes" : "no"}`,
    "--load-scripts=no",
  ];

  // Keep mpv in idle mode so it holds the IPC socket open waiting for
  // loadfile commands. Without this, mpv may exit immediately before
  // the IPC connection is established (affects all platforms).
  mpvArgs.push("--idle=yes");

  if (audioFilters.length > 0) {
    mpvArgs.push(`--af=${audioFilters.join(",")}`);
  }

  if (options.proxy) {
    mpvArgs.push(`--http-proxy=${options.proxy}`);
  }

  appendMpvYtdlCookieArgs(mpvArgs, {
    cookiesFile: options.cookiesFile,
    cookiesFromBrowser: options.cookiesFromBrowser,
  });

  if (options.subtitlesEnabled) {
    mpvArgs.push("--slang=en", "--sub-scale=1.3");
  }

  const { args: extraArgs, stripped } = sanitizeMpvExtraArgs(
    options.mpvExtraArgs,
  );
  if (stripped.length > 0) {
    logger.warn(
      "PlayerService",
      "Stripped denied mpvExtraArgs that would break IPC",
      { stripped },
    );
  }
  if (extraArgs.length > 0) {
    mpvArgs.push(...extraArgs);
  }

  return mpvArgs;
}

const EQUALIZER_PRESET_FILTERS: Record<EqualizerPreset, string[]> = {
  flat: [],
  bass_boost: ["equalizer=f=60:width_type=o:width=2:g=5"],
  vocal: ["equalizer=f=2500:width_type=o:width=2:g=3"],
  bright: [
    "equalizer=f=4000:width_type=o:width=2:g=3",
    "equalizer=f=8000:width_type=o:width=2:g=2",
  ],
  warm: [
    "equalizer=f=100:width_type=o:width=2:g=4",
    "equalizer=f=250:width_type=o:width=2:g=2",
  ],
};

export type PlayerEventCallback = (event: {
  timePos?: number;
  duration?: number;
  paused?: boolean;
  eof?: boolean;
  subtitle?: string | null;
  ipcDisconnected?: boolean;
  streamMetadata?: StreamNowPlaying | null;
}) => void;

export function isValidIpcPipePath(
  pipePath: string | null | undefined,
): pipePath is string {
  if (!pipePath || typeof pipePath !== "string") {
    return false;
  }

  const trimmed = pipePath.trim();
  if (!trimmed) {
    return false;
  }

  if (process.platform === "win32") {
    return (
      trimmed.startsWith("\\\\.\\pipe\\") || trimmed.startsWith("//./pipe/")
    );
  }

  return trimmed.startsWith("/");
}

export function normalizeIpcPipePath(pipePath: string): string {
  const trimmed = pipePath.trim();
  if (!trimmed) {
    throw new Error("IPC pipe path is empty");
  }

  if (process.platform === "win32") {
    if (trimmed.startsWith("//./pipe/")) {
      return `\\\\.\\pipe\\${trimmed.slice("//./pipe/".length).replace(/\//g, "\\")}`;
    }

    if (!trimmed.startsWith("\\\\.\\pipe\\")) {
      throw new Error(`Invalid Windows IPC pipe path: ${trimmed}`);
    }

    return trimmed;
  }

  return trimmed;
}

export function connectToMpvIpc(pipePath: string): Socket {
  const normalized = normalizeIpcPipePath(pipePath);

  return connect({ path: normalized });
}

class PlayerService {
  private static instance: PlayerService;
  private mpvProcess: ChildProcess | null = null;
  private ipcSocket: Socket | null = null;
  private ipcPath: string | null = null;
  private currentUrl: string | null = null;
  private currentVolume = 70;
  private currentSpeed = 1;
  private isPlaying = false;
  private eventCallback: PlayerEventCallback | null = null;
  private ipcConnectRetries = 0;
  private readonly maxIpcRetries = 10;
  /** Reconnect must fail fast — pause/resume should not block ~5s on a dead pipe. */
  private readonly maxIpcReconnectAttempts = 4;
  private readonly ipcReconnectRetryDelayMs =
    process.platform === "win32" ? 100 : 75;
  private ipcConnectGeneration = 0;
  private ipcConnectPending: Promise<void> | null = null;
  private ipcConnectAbort: ((error: Error) => void) | null = null;
  private pendingIpcTimers: ReturnType<typeof setTimeout>[] = [];
  private currentTrackId: string | null = null; // Track currently playing
  private playSessionId = 0; // Incremented per play() call for unique IPC paths
  private playGeneration = 0; // Invalidates stale play() promises when stop() kills mpv
  private lastVolumeChangeTimestamp = 0; // For correlating volume changes with pause events
  private intentionalIpcTeardown = false;
  /** True while stop() tears down mpv so eof-reached from kill is ignored. */
  private suppressEofEvents = false;
  private ipcReconnectInFlight: Promise<boolean> | null = null;
  private ipcReadBuffer = "";

  private constructor() {
    // mpv is spawned detached with --idle=yes, so it outlives this process
    // unless killed. detach() clears mpvProcess first, so background
    // playback still survives an intentional detach.
    process.once("exit", () => {
      if (this.mpvProcess) {
        this.stop({ sync: true });
      }
    });
  }

  static getInstance(): PlayerService {
    if (!PlayerService.instance) {
      PlayerService.instance = new PlayerService();
    }
    return PlayerService.instance;
  }

  getCurrentTrackId(): string | null {
    return this.currentTrackId;
  }

  /**
   * Register callback for player events (time position, duration updates)
   */
  onEvent(callback: PlayerEventCallback): void {
    this.eventCallback = callback;
  }

  /**
   * Generate IPC socket path based on platform, unique per play session
   */
  private getIpcPath(): string {
    if (process.platform === "win32") {
      // Windows named pipe
      return `\\\\.\\pipe\\mpvsocket-${process.pid}-${this.playSessionId}`;
    }

    // Unix domain socket — use os.tmpdir() for portability (Fedora,
    // snap/flatpak, and systemd PrivateTmp all honour this).
    return path.join(
      os.tmpdir(),
      `mpvsocket-${process.pid}-${this.playSessionId}`,
    );
  }

  private getMpvCommand(): string {
    const configuredPath = process.env["MPV_PATH"]?.trim();
    if (configuredPath) {
      return configuredPath;
    }

    return process.platform === "win32" ? "mpv.exe" : "mpv";
  }

  private invalidateIpcConnect(): void {
    this.ipcConnectGeneration++;
    for (const timer of this.pendingIpcTimers) {
      clearTimeout(timer);
    }

    this.pendingIpcTimers = [];
    this.ipcConnectRetries = 0;

    if (this.ipcConnectAbort) {
      this.ipcConnectAbort(new Error("IPC connection aborted"));
      this.ipcConnectAbort = null;
    }

    this.ipcConnectPending = null;
  }

  private scheduleIpcTimer(
    delayMs: number,
    generation: number,
    fn: () => void,
  ): void {
    const timer = setTimeout(() => {
      this.pendingIpcTimers = this.pendingIpcTimers.filter(
        pendingTimer => pendingTimer !== timer,
      );
      if (generation !== this.ipcConnectGeneration) {
        return;
      }

      fn();
    }, delayMs);
    this.pendingIpcTimers.push(timer);
  }

  private destroyIpcSocket(): void {
    this.ipcReadBuffer = "";
    if (!this.ipcSocket || this.ipcSocket.destroyed) {
      this.ipcSocket = null;
      return;
    }

    this.intentionalIpcTeardown = true;
    this.ipcSocket.removeAllListeners();
    this.ipcSocket.destroy();
    this.ipcSocket = null;
    this.intentionalIpcTeardown = false;
  }

  /**
   * Connect to mpv IPC socket and optionally load a URL via loadfile
   */
  private async connectIpc(
    urlToLoad?: string,
    options: {
      maxAttempts?: number;
      retryDelayMs?: number;
      startSeconds?: number;
    } = {},
  ): Promise<void> {
    if (!isValidIpcPipePath(this.ipcPath)) {
      throw new Error("IPC path not set");
    }

    const pipePath = normalizeIpcPipePath(this.ipcPath);
    const generation = this.ipcConnectGeneration;
    const maxAttempts = options.maxAttempts ?? this.maxIpcRetries * 2;
    const retryDelayMs =
      options.retryDelayMs ?? (process.platform === "win32" ? 250 : 200);
    this.ipcConnectRetries = 0;
    let settled = false;

    return new Promise<void>((resolve, reject) => {
      const isStale = () => generation !== this.ipcConnectGeneration;

      const abortIfStale = (): boolean => {
        if (!settled && isStale()) {
          settled = true;
          reject(new Error("IPC connection aborted"));
          return true;
        }

        return false;
      };

      const rejectOnce = (error: Error) => {
        if (settled) {
          return;
        }

        settled = true;
        reject(error);
      };

      const scheduleRetry = () => {
        if (abortIfStale()) {
          return;
        }

        if (this.ipcConnectRetries < maxAttempts) {
          this.ipcConnectRetries++;
          this.scheduleIpcTimer(retryDelayMs, generation, attemptConnect);
          return;
        }

        rejectOnce(
          new Error(
            `Failed to connect to IPC socket after ${maxAttempts} attempts`,
          ),
        );
      };

      const attemptConnect = () => {
        if (abortIfStale()) {
          return;
        }

        if (!isValidIpcPipePath(this.ipcPath)) {
          rejectOnce(new Error("IPC path not set"));
          return;
        }

        logger.debug("PlayerService", "Attempting IPC connection", {
          path: pipePath,
          attempt: this.ipcConnectRetries + 1,
        });

        this.destroyIpcSocket();

        let socket: Socket;
        try {
          socket = connectToMpvIpc(pipePath);
        } catch (error) {
          logger.debug("PlayerService", "IPC synchronous connect failure", {
            error: formatError(error),
            attempt: this.ipcConnectRetries + 1,
          });
          scheduleRetry();
          return;
        }

        this.ipcSocket = socket;

        socket.on("connect", () => {
          if (abortIfStale()) {
            socket.destroy();
            return;
          }

          logger.info("PlayerService", "IPC socket connected");
          this.ipcConnectRetries = 0;

          // Request property observations
          this.sendIpcCommand(["observe_property", 1, "time-pos"]);
          this.sendIpcCommand(["observe_property", 2, "duration"]);
          this.sendIpcCommand(["observe_property", 3, "pause"]);
          this.sendIpcCommand(["observe_property", 4, "eof-reached"]);
          this.sendIpcCommand(["observe_property", 6, "metadata"]);

          // Observe subtitles if enabled
          const config = getConfigService();
          if (config.get("subtitlesEnabled")) {
            this.sendIpcCommand(["observe_property", 5, "sub-text"]);
          }

          // Load the URL via IPC after socket is connected.
          // This ensures mpv is fully ready before we ask it to
          // resolve a YouTube URL through yt-dlp.
          if (urlToLoad) {
            try {
              const parsed = new URL(urlToLoad);
              logger.info("PlayerService", "Loading URL via IPC loadfile", {
                url: `${parsed.origin}${parsed.pathname}`,
              });
            } catch {
              logger.info("PlayerService", "Loading URL via IPC loadfile");
            }
            const loadfile = buildLoadfileCommand(
              urlToLoad,
              options.startSeconds,
            );
            if (loadfile.length > 2) {
              logger.info("PlayerService", "Resuming loadfile at offset", {
                startSeconds: options.startSeconds,
              });
            }
            this.sendIpcCommand(loadfile);
            this.sendIpcCommand(["set_property", "pause", false]);
          }

          settled = true;
          resolve();
        });

        // Decode via the socket's StringDecoder: converting each Buffer
        // chunk separately corrupts multi-byte UTF-8 split across chunks.
        socket.setEncoding("utf8");
        socket.on("data", (data: string) => {
          const drained = drainMpvIpcLines(this.ipcReadBuffer, data);
          this.ipcReadBuffer = drained.remainder;
          for (const line of drained.lines) {
            this.handleIpcLine(line);
          }
        });

        socket.on("error", (err: Error) => {
          logger.debug("PlayerService", "IPC socket error", {
            error: formatError(err),
            attempt: this.ipcConnectRetries + 1,
            settled,
          });

          const mpvAlive = Boolean(this.mpvProcess && !this.mpvProcess.killed);
          const wasEstablished = settled && this.ipcSocket === socket;

          if (this.ipcSocket === socket) {
            this.destroyIpcSocket();
          }

          if (!settled) {
            scheduleRetry();
            return;
          }

          // Post-handshake disconnect: notify UI so it can reconnect.
          if (wasEstablished && mpvAlive) {
            logger.warn("PlayerService", "IPC error while mpv still running");
            this.eventCallback?.({ ipcDisconnected: true });
          }
        });

        socket.on("close", () => {
          logger.debug("PlayerService", "IPC socket closed", {
            intentional: this.intentionalIpcTeardown,
            hasMpvProcess: Boolean(this.mpvProcess),
          });
          if (this.ipcSocket === socket) {
            this.ipcSocket = null;
          }

          if (
            !this.intentionalIpcTeardown &&
            settled &&
            this.mpvProcess &&
            !this.mpvProcess.killed
          ) {
            logger.warn(
              "PlayerService",
              "IPC disconnected while mpv still running",
            );
            this.eventCallback?.({ ipcDisconnected: true });
          }
        });
      };

      attemptConnect();
    });
  }

  /**
   * Send command to mpv via IPC
   */
  private sendIpcCommand(command: unknown[]): void {
    if (!this.ipcSocket || this.ipcSocket.destroyed) {
      logger.warn(
        "PlayerService",
        "Cannot send IPC command: socket not connected",
      );
      return;
    }

    const message = JSON.stringify({ command }) + "\n";
    this.ipcSocket.write(message);

    logger.debug("PlayerService", "Sent IPC command", {
      command: command[0],
    });
  }

  /**
   * Handle one newline-delimited IPC JSON line from mpv.
   */
  private handleIpcLine(line: string): void {
    try {
      const message = JSON.parse(line) as {
        event?: string;
        name?: string;
        data?: unknown;
        reason?: string;
        error?: string;
      };

      if (message.event === "property-change" && message.name) {
        this.handlePropertyChange({
          name: message.name,
          data: message.data,
        });
        return;
      }

      if (message.event === "end-file") {
        this.handleEndFileEvent(message.reason);
        return;
      }

      if (message.error !== "success" && message.error) {
        logger.warn("PlayerService", "IPC error response", {
          error: message.error,
        });
      }
    } catch (err) {
      logger.debug("PlayerService", "Failed to parse IPC message", {
        data: line,
        error: formatError(err),
      });
    }
  }

  private handleEndFileEvent(reason?: string): void {
    if (!this.eventCallback) {
      return;
    }

    if (this.suppressEofEvents) {
      logger.debug("PlayerService", "Ignoring end-file during stop()", {
        reason,
      });
      return;
    }

    if (!isNaturalEndFileReason(reason)) {
      logger.debug("PlayerService", "Ignoring non-natural end-file", {
        reason,
      });
      return;
    }

    if (reason === "error") {
      this.isPlaying = false;
      logger.warn("PlayerService", "Playback ended with error");
      this.eventCallback({ eof: true });
      return;
    }

    this.isPlaying = false;
    logger.info("PlayerService", "End of file (end-file event)", { reason });
    this.eventCallback({ eof: true });
  }

  /**
   * Handle property change events from mpv
   */
  private handlePropertyChange(message: { name: string; data: unknown }): void {
    if (!this.eventCallback) return;

    const event: {
      timePos?: number;
      duration?: number;
      paused?: boolean;
      eof?: boolean;
      subtitle?: string | null;
      streamMetadata?: StreamNowPlaying | null;
    } = {};

    switch (message.name) {
      case "time-pos":
        event.timePos = message.data as number;
        break;

      case "duration":
        event.duration = message.data as number;
        break;

      case "pause": {
        event.paused = message.data as boolean;
        // Check if this pause occurred shortly after a volume change
        const timeSinceVolumeChange =
          Date.now() - this.lastVolumeChangeTimestamp;
        const isRecentVolumeChange = timeSinceVolumeChange < 1000; // within 1 second
        logger.debug("PlayerService", "Pause state changed", {
          paused: event.paused,
          currentVolume: this.currentVolume,
          isPlaying: this.isPlaying,
          ipcSocketConnected: Boolean(
            this.ipcSocket && !this.ipcSocket.destroyed,
          ),
          timeSinceVolumeChangeMs: timeSinceVolumeChange,
          isRecentVolumeChange,
          stack: new Error().stack,
        });
        break;
      }

      case "eof-reached":
        if (this.suppressEofEvents) {
          logger.debug("PlayerService", "Ignoring eof-reached during stop()");
          return;
        }
        event.eof = message.data as boolean;
        if (event.eof) {
          this.isPlaying = false;
          logger.info("PlayerService", "End of file reached");
        }
        break;

      case "sub-text":
        if (typeof message.data === "string" && message.data.trim()) {
          event.subtitle = message.data;
        } else {
          event.subtitle = null;
        }
        break;

      case "metadata":
        event.streamMetadata = parseStreamMetadata(message.data);
        break;

      default:
        // Log any other property changes for investigation
        logger.debug("PlayerService", "Other property change", {
          property: message.name,
          data: message.data,
          currentVolume: this.currentVolume,
          isPlaying: this.isPlaying,
        });
        break;
    }

    // Log property-change events that aren't explicitly handled above
    if (
      message.name !== "time-pos" &&
      message.name !== "duration" &&
      message.name !== "pause" &&
      message.name !== "eof-reached" &&
      message.name !== "sub-text" &&
      message.name !== "metadata"
    ) {
      logger.debug("PlayerService", "Unhandled property change", {
        property: message.name,
        data: message.data,
      });
    }

    this.eventCallback(event);
  }

  async play(url: string, options?: PlayOptions): Promise<void> {
    logger.info("PlayerService", "play() called with mpv", {
      urlLength: url.length,
      urlPreview: url.substring(0, 100),
      volume: options?.volume || this.currentVolume,
    });

    const videoIdMatch = url.match(/[?&]v=([^&]+)/);
    const videoId = videoIdMatch ? videoIdMatch[1] : null;
    const playbackId = options?.trackId ?? videoId;

    if (
      playbackId &&
      this.currentTrackId === playbackId &&
      this.mpvProcess &&
      this.isPlaying
    ) {
      logger.info(
        "PlayerService",
        "Same track already playing, skipping spawn",
        {
          playbackId,
        },
      );
      return;
    }

    this.currentTrackId = playbackId ?? null;

    // Stop any existing playback
    this.stop();

    // stop() clears currentTrackId when killing a prior process — restore it
    this.currentTrackId = playbackId ?? null;
    // New play owns events again; stop() had suppressed teardown EOF noise.
    this.suppressEofEvents = false;

    this.currentUrl = url;
    if (options?.volume !== undefined) {
      this.currentVolume = options.volume;
    }
    if (options?.speed !== undefined) {
      this.currentSpeed = clampPlaybackSpeed(options.speed);
    }

    // Pass absolute/file paths through; build YouTube URL from videoId otherwise
    const playUrl = classifyPlayMedia(url);

    // Increment session ID for a unique IPC socket path per play call
    this.playSessionId++;
    const playGeneration = ++this.playGeneration;

    // Generate IPC socket path
    this.ipcPath = this.getIpcPath();

    return new Promise<void>((resolve, reject) => {
      try {
        logger.debug("PlayerService", "Spawning mpv process with IPC", {
          url: playUrl,
          volume: this.currentVolume,
          speed: this.currentSpeed,
          ipcPath: this.ipcPath,
        });

        const config = getConfigService();
        const mpvArgs = buildMpvArgs(this.ipcPath!, {
          volume: this.currentVolume,
          speed: options?.speed ?? this.currentSpeed,
          audioNormalization: options?.audioNormalization,
          proxy: options?.proxy ?? config.get("proxy"),
          cookiesFile: options?.cookiesFile ?? config.get("cookiesFile"),
          cookiesFromBrowser:
            options?.cookiesFromBrowser ?? config.get("cookiesFromBrowser"),
          gaplessPlayback: options?.gaplessPlayback,
          crossfadeDuration:
            options?.crossfadeDuration ?? config.get("crossfadeDuration"),
          equalizerPreset:
            options?.equalizerPreset ?? config.get("equalizerPreset"),
          volumeFadeDuration:
            options?.volumeFadeDuration ?? config.get("volumeFadeDuration"),
          duration: options?.duration,
          subtitlesEnabled: config.get("subtitlesEnabled"),
          mpvExtraArgs: options?.mpvExtraArgs ?? config.get("mpvExtraArgs"),
        });

        // Log the exact mpv command for debugging platform-specific issues
        logger.debug("PlayerService", "Spawning mpv", {
          command: this.getMpvCommand(),
          args: mpvArgs,
          platform: process.platform,
          pid: process.pid,
        });

        // Capture process in local var so stale exit handlers from a killed
        // process don't overwrite state belonging to a newly-spawned process.
        const spawnedProcess = spawn(this.getMpvCommand(), mpvArgs, {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        this.mpvProcess = spawnedProcess;

        if (!spawnedProcess.stdout || !spawnedProcess.stderr) {
          throw new Error("Failed to create mpv process streams");
        }

        this.isPlaying = true;
        let isResolved = false;
        let playbackStarted = false;
        let mpvStderr = "";

        const isStalePlay = () => playGeneration !== this.playGeneration;

        const handleSuccess = () => {
          if (!isResolved && !isStalePlay()) {
            isResolved = true;
            playbackStarted = true;
            resolve();
          }
        };

        const handleError = (err: Error) => {
          if (!isResolved && !isStalePlay()) {
            isResolved = true;
            reject(err);
          }
        };

        // Connect to IPC socket after a delay (longer on Windows).
        // Expose the pending promise before the delay so resume() during
        // the connect window awaits instead of restarting the track.
        const ipcDelay = process.platform === "win32" ? 500 : 200;
        const connectGeneration = this.ipcConnectGeneration;
        this.ipcConnectPending = new Promise<void>((resolve, reject) => {
          this.ipcConnectAbort = reject;
          this.scheduleIpcTimer(ipcDelay, connectGeneration, () => {
            // If mpv already exited (e.g. bad args, missing binary,
            // platform-specific crash) reject immediately instead of
            // burning through all IPC retries.
            if (!this.mpvProcess || this.mpvProcess.killed) {
              const detail = mpvStderr ? `: ${mpvStderr}` : "";
              reject(
                new Error(`mpv exited before IPC socket was created${detail}`),
              );
              this.stop();
              return;
            }

            this.connectIpc(playUrl, {
              startSeconds: options?.startSeconds,
            })
              .then(() => {
                this.ipcConnectAbort = null;
                this.ipcConnectPending = null;
                resolve();
                handleSuccess();
              })
              .catch(error => {
                this.ipcConnectAbort = null;
                this.ipcConnectPending = null;
                reject(error);

                const mpvAlive =
                  Boolean(this.mpvProcess) && !this.mpvProcess!.killed;
                const exitHint = mpvAlive
                  ? "mpv is still running but IPC socket was not created"
                  : "mpv exited before IPC socket was created";
                logger.warn("PlayerService", "Failed to connect IPC", {
                  error: formatError(error),
                  detail: exitHint,
                });
                // IPC failed - mpv is idle with no URL loaded, clean it up
                this.stop();
                handleError(
                  new Error(
                    `IPC connection failed: ${error.message} (${exitHint})`,
                  ),
                );
              });
          });
        });
        // Avoid unhandledRejection when stop() aborts with no resume() waiter.
        void this.ipcConnectPending.catch(() => {});

        // Handle stdout (should be minimal with --really-quiet)
        spawnedProcess.stdout.on("data", (data: Buffer) => {
          logger.debug("PlayerService", "mpv stdout", {
            output: data.toString().trim(),
          });
        });

        // Handle stderr (errors)
        spawnedProcess.stderr.on("data", (data: Buffer) => {
          const error = data.toString().trim();
          if (error) {
            mpvStderr = mpvStderr ? `${mpvStderr}\n${error}` : error;
            logger.error("PlayerService", "mpv stderr", { error });
          }
        });

        // Handle process exit — guard against stale handlers from killed processes
        spawnedProcess.on("exit", (code, signal) => {
          logger.info("PlayerService", "mpv process exited", {
            code,
            signal,
            wasPlaying: this.isPlaying,
            stale: isStalePlay(),
            stderr: mpvStderr || "(empty)",
          });

          if (isStalePlay()) {
            return;
          }

          // Only update shared state if this is still the active process
          if (this.mpvProcess === spawnedProcess) {
            this.isPlaying = false;
            this.mpvProcess = null;
          }

          // With --idle=yes, mpv should not exit after a track. An exit
          // after IPC connect is unexpected — notify so UI can recover.
          if (playbackStarted) {
            logger.warn(
              "PlayerService",
              "mpv exited after playback started — notifying UI",
              { code, signal },
            );
            this.eventCallback?.({ ipcDisconnected: true });
          }

          if (code === 0) {
            handleSuccess();
          } else if (code !== null && code > 0) {
            logger.error("PlayerService", "mpv exited with non-zero code", {
              code,
              signal,
              stderr: mpvStderr,
            });
            const stderrHint = mpvStderr ? `: ${mpvStderr}` : "";
            handleError(new Error(`mpv exited with code ${code}${stderrHint}`));
          }
        });

        // Handle errors — same guard
        spawnedProcess.on("error", (error: Error) => {
          logger.error("PlayerService", "mpv process error", {
            ...formatErrorData(error),
          });
          if (isStalePlay()) {
            return;
          }

          if (this.mpvProcess === spawnedProcess) {
            this.isPlaying = false;
            this.mpvProcess = null;
          }

          if ("code" in error && error.code === "ENOENT") {
            handleError(
              new Error(
                "mpv executable not found. Install mpv and ensure it's in PATH (or set MPV_PATH).",
              ),
            );
            return;
          }

          handleError(error);
        });

        logger.info("PlayerService", "mpv process started successfully");
      } catch (error) {
        logger.error("PlayerService", "Exception in play()", {
          ...formatErrorData(error),
        });
        this.isPlaying = false;
        reject(error);
      }
    });
  }

  async pause(): Promise<void> {
    logger.debug("PlayerService", "pause() called", {
      hasIpcSocket: Boolean(this.ipcSocket),
      ipcDestroyed: this.ipcSocket?.destroyed ?? true,
      hasMpvProcess: this.hasMpvProcess(),
    });
    this.isPlaying = false;

    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      this.sendIpcCommand(["set_property", "pause", true]);
      return;
    }

    // IPC dropped but mpv still running — reconnect so pause actually reaches mpv.
    if (this.hasMpvProcess() && isValidIpcPipePath(this.ipcPath)) {
      const reconnected = await this.tryReconnectIpc();
      if (reconnected && this.ipcSocket && !this.ipcSocket.destroyed) {
        this.sendIpcCommand(["set_property", "pause", true]);
        return;
      }

      // Leave orphan mpv running — killing it turns a transient IPC blip
      // into a hard stop. UI can show a soft error and retry.
      logger.warn(
        "PlayerService",
        "pause() could not reach orphan mpv — leaving process running",
      );
    }
  }

  async resume(): Promise<void> {
    const resumeGeneration = this.playGeneration;

    logger.debug("PlayerService", "resume() called", {
      isPlaying: this.isPlaying,
      hasIpcSocket: Boolean(this.ipcSocket),
      ipcDestroyed: this.ipcSocket?.destroyed ?? true,
      hasMpvProcess: Boolean(this.mpvProcess),
      hasPendingConnect: Boolean(this.ipcConnectPending),
      currentTrackId: this.currentTrackId,
    });

    // An IPC connection may still be in flight (mpv is spawned but the
    // socket connects ~200ms later). Wait for it instead of falling
    // through to the restart fallback, which would replay the track
    // from the beginning.
    if (this.ipcConnectPending) {
      try {
        await this.ipcConnectPending;
      } catch {
        // Connection failed or aborted; generation check below decides.
      }
    }

    if (resumeGeneration !== this.playGeneration) {
      logger.debug(
        "PlayerService",
        "resume() aborted: play generation changed",
      );
      return;
    }

    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      this.isPlaying = true;
      this.sendIpcCommand(["set_property", "pause", false]);
      if (this.currentVolume !== undefined) {
        setTimeout(() => {
          this.sendIpcCommand(["set_property", "volume", this.currentVolume]);
        }, 100);
      }

      return;
    }

    // IPC dropped but mpv is still alive — reconnect before restarting.
    if (this.hasMpvProcess() && isValidIpcPipePath(this.ipcPath)) {
      const reconnected = await this.tryReconnectIpc();
      if (resumeGeneration !== this.playGeneration) {
        return;
      }
      if (reconnected && this.ipcSocket && !this.ipcSocket.destroyed) {
        this.isPlaying = true;
        this.sendIpcCommand(["set_property", "pause", false]);
        return;
      }
    }

    if (this.currentUrl) {
      logger.info("PlayerService", "Resume fallback: restarting track");
      this.isPlaying = true;
      void this.play(this.currentUrl, {
        volume: this.currentVolume,
        speed: this.currentSpeed,
      });
      return;
    }

    logger.warn("PlayerService", "resume() ignored: no IPC session or URL");
  }

  hasActivePlaybackSession(): boolean {
    return Boolean(this.ipcSocket && !this.ipcSocket.destroyed);
  }

  hasMpvProcess(): boolean {
    return Boolean(this.mpvProcess && !this.mpvProcess.killed);
  }

  /**
   * Reconnect IPC to a still-running mpv without reloading the current file.
   */
  async tryReconnectIpc(): Promise<boolean> {
    // Block during initial connection attempt
    if (this.ipcConnectPending) {
      return true;
    }

    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      return true;
    }

    if (!isValidIpcPipePath(this.ipcPath)) {
      return false;
    }

    if (this.ipcReconnectInFlight) {
      return this.ipcReconnectInFlight;
    }

    this.ipcReconnectInFlight = (async () => {
      try {
        logger.info("PlayerService", "Attempting IPC reconnect", {
          ipcPath: this.ipcPath,
        });
        // Observe properties only — never loadfile on reconnect (that
        // restarts the track and feels like a random stop on Windows).
        // Keep the retry budget short so pause/resume stay responsive
        // when the pipe is gone (full connect allows mpv startup lag).
        await this.connectIpc(undefined, {
          maxAttempts: this.maxIpcReconnectAttempts,
          retryDelayMs: this.ipcReconnectRetryDelayMs,
        });
        logger.info("PlayerService", "IPC reconnect succeeded");
        return true;
      } catch (error) {
        logger.warn("PlayerService", "IPC reconnect failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      } finally {
        this.ipcReconnectInFlight = null;
      }
    })();

    return this.ipcReconnectInFlight;
  }

  /**
   * Stop playback and kill mpv. Pass `sync: true` when the process is about
   * to exit (signal handlers, 'exit' listeners): the async Windows taskkill
   * is not guaranteed to run once process.exit() has been called.
   */
  stop(options: { sync?: boolean } = {}): void {
    logger.debug("PlayerService", "stop() called", {
      sync: options.sync ?? false,
      stack: new Error().stack,
    });

    this.suppressEofEvents = true;
    this.invalidateIpcConnect();
    this.playGeneration++;
    this.destroyIpcSocket();

    if (this.mpvProcess) {
      try {
        // On Windows, use taskkill to kill the entire process tree
        // (mpv spawns yt-dlp as a child — SIGTERM only kills mpv, not yt-dlp)
        if (process.platform === "win32" && this.mpvProcess.pid) {
          const taskkillArgs = [
            "/F",
            "/T",
            "/PID",
            String(this.mpvProcess.pid),
          ];
          if (options.sync) {
            spawnSync("taskkill", taskkillArgs, {
              stdio: "ignore",
              windowsHide: true,
              timeout: 5000,
            });
          } else {
            spawn("taskkill", taskkillArgs, {
              stdio: "ignore",
              detached: true,
            }).unref();
          }
        } else {
          this.mpvProcess.kill("SIGTERM");
        }

        this.mpvProcess = null;
        this.isPlaying = false;
        this.currentTrackId = null;
        logger.info("PlayerService", "mpv process killed");
      } catch (error) {
        logger.error("PlayerService", "Error killing mpv process", {
          error: formatError(error),
        });
      }
    }

    this.ipcPath = null;
  }

  /**
   * Detach mode: Save state and clear references without killing mpv process
   * Returns the IPC path and current URL for later reattachment
   */
  detach(): { ipcPath: string | null; currentUrl: string | null } {
    logger.info("PlayerService", "Detaching from player", {
      ipcPath: this.ipcPath,
      currentUrl: this.currentUrl,
    });

    const info = {
      ipcPath: this.ipcPath,
      currentUrl: this.currentUrl,
    };

    this.invalidateIpcConnect();
    this.destroyIpcSocket();

    if (this.mpvProcess) {
      // Close piped stdio handles so Node has no open references that could
      // prevent clean exit or send SIGHUP to the detached mpv process.
      this.mpvProcess.stdout?.destroy();
      this.mpvProcess.stderr?.destroy();
      // Allow detached mpv process to survive after CLI exits.
      this.mpvProcess.unref();
    }

    // Clear references but DON'T kill mpv process - it keeps playing
    this.mpvProcess = null;
    this.isPlaying = false;

    return info;
  }

  /**
   * Reattach to an existing mpv process via IPC
   */
  async reattach(
    ipcPath: string,
    options?: { trackId?: string; currentUrl?: string },
  ): Promise<void> {
    if (!isValidIpcPipePath(ipcPath)) {
      throw new Error("Invalid IPC pipe path for reattach");
    }

    logger.info("PlayerService", "Reattaching to player", { ipcPath });

    this.suppressEofEvents = false;
    this.invalidateIpcConnect();
    this.destroyIpcSocket();
    this.ipcPath = normalizeIpcPipePath(ipcPath);
    await this.connectIpc();
    this.isPlaying = true;

    if (options?.trackId) this.currentTrackId = options.trackId;
    if (options?.currentUrl) this.currentUrl = options.currentUrl;

    logger.info("PlayerService", "Successfully reattached to player");
  }

  setVolume(volume: number): void {
    logger.debug("PlayerService", "setVolume() called", {
      oldVolume: this.currentVolume,
      newVolume: volume,
      isPlaying: this.isPlaying,
      ipcSocketConnected: Boolean(this.ipcSocket && !this.ipcSocket.destroyed),
      stack: new Error().stack,
    });
    this.currentVolume = Math.max(0, Math.min(100, volume));

    // Record timestamp for correlation with pause events
    this.lastVolumeChangeTimestamp = Date.now();

    // Update mpv volume via IPC if connected
    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      const command = ["set_property", "volume", this.currentVolume];
      logger.debug("PlayerService", "Sending IPC volume command", {
        command: command[0],
        volume: this.currentVolume,
      });
      this.sendIpcCommand(command);
    }
  }

  getVolume(): number {
    return this.currentVolume;
  }

  seek(positionSeconds: number): void {
    const seconds = Math.max(0, positionSeconds);
    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      this.sendIpcCommand(["set_property", "time-pos", seconds]);
    }
  }

  setSpeed(speed: number): void {
    const clamped = clampPlaybackSpeed(speed);
    this.currentSpeed = clamped;
    logger.debug("PlayerService", "setSpeed() called", { speed: clamped });
    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      this.sendIpcCommand(["set_property", "speed", clamped]);
    }
  }

  setABLoop(a: number | null, b: number | null): void {
    logger.debug("PlayerService", "setABLoop() called", { a, b });
    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      this.sendIpcCommand(["set_property", "ab-loop-a", a !== null ? a : "no"]);
      this.sendIpcCommand(["set_property", "ab-loop-b", b !== null ? b : "no"]);
    }
  }

  isCurrentlyPlaying(): boolean {
    return this.isPlaying;
  }
}

export const getPlayerService = (): PlayerService =>
  PlayerService.getInstance();
