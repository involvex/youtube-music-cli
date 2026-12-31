import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";

import { normalizeRecordingMaxMinutes } from "../../types/config.types.ts";
import type { LiveStreamEntry } from "../../types/live-stream.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import { normalizeDownloadDirectory } from "../../utils/download-path.ts";
import { sanitizeDownloadFilename } from "../../utils/local-track.ts";
import { getConfigService } from "../config/config.service.ts";
import {
  getLiveStreamById,
  getLiveStreams,
} from "../live-streams/live-streams.service.ts";
import { logger } from "../logger/logger.service.ts";
import {
  appendYtDlpCookieArgs,
  COOKIES_BOT_HINT,
  formatPlaybackErrorMessage,
  isYouTubeBotCheckError,
} from "../player/ytdl-cookies.ts";

export type RecordingTarget = {
  name: string;
  url: string;
  sourceTag: string;
};

export type RecordingTargetInput =
  | string
  | RecordingTarget
  | (Pick<LiveStreamEntry, "name" | "url"> & {
      sourceTag?: string;
      id?: string;
    });

export type RecordingStatus = "finished" | "cancelled" | "error";

export type RecordingInfo = {
  name: string;
  url: string;
  sourceTag: string;
  outputDirectory: string;
  /** Output path without extension; yt-dlp appends the real one via `%(ext)s`. */
  outputBase: string;
  startedAt: string;
  pid: number | undefined;
};

export type RecordingResult = {
  status: RecordingStatus;
  name: string;
  url: string;
  outputDirectory: string;
  outputPath: string;
  filePath: string | null;
  bytes: number;
  durationSeconds: number;
  exitCode: number | null;
  signal: string | null;
  error?: string;
  startedAt: string;
  stoppedAt: string;
};

export type RecordingSession = RecordingInfo & {
  done: Promise<RecordingResult>;
};

export type StartRecordingOptions = {
  directory?: string;
  durationSeconds?: number;
  name?: string;
};

type DataListener = (chunk: unknown) => void;
type ExitListener = (code: number | null, signal: string | null) => void;
type ErrorListener = (error: Error) => void;

export interface SpawnedProcessLike {
  pid?: number;
  kill(signal?: string): boolean;
  on(event: "exit", listener: ExitListener): unknown;
  on(event: "error", listener: ErrorListener): unknown;
  stdout?: { on(event: "data", listener: DataListener): unknown } | null;
  stderr?: { on(event: "data", listener: DataListener): unknown } | null;
}

export type SpawnProcessFn = (
  command: string,
  args: string[],
) => SpawnedProcessLike;

export type LiveRecordingServiceOptions = {
  spawnProcess?: SpawnProcessFn;
  /** Grace between SIGINT → SIGTERM → SIGKILL (default 5000 ms). */
  stopGraceMs?: number;
  directory?: string;
  enabled?: boolean;
  cookiesFile?: string;
  cookiesFromBrowser?: "chrome" | "firefox" | "edge" | "brave";
  registerExitCleanup?: boolean;
};

const DEFAULT_STOP_GRACE_MS = 5000;
const STDERR_TAIL_CHARS = 4096;
const PREFERRED_AUDIO_EXTENSIONS = [
  "mp3",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "flac",
  "webm",
  "wav",
] as const;
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function defaultSpawnProcess(
  command: string,
  args: string[],
): SpawnedProcessLike {
  return spawn(command, args, {
    windowsHide: true,
  }) as unknown as SpawnedProcessLike;
}

function parseSourceUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid stream URL: ${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported stream URL scheme "${parsed.protocol}". Only http(s) stream URLs can be recorded.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error("Stream URLs with embedded credentials are not supported.");
  }
  return parsed;
}

function youtubeVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be" || host.endsWith(".youtu.be")) {
    const id = url.pathname.split("/").filter(Boolean)[0];
    return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
  }
  if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    const v = url.searchParams.get("v");
    if (v && YOUTUBE_VIDEO_ID.test(v)) {
      return v;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    const liveIndex = segments.indexOf("live");
    const candidate = liveIndex >= 0 ? segments[liveIndex + 1] : segments[0];
    return candidate && YOUTUBE_VIDEO_ID.test(candidate) ? candidate : null;
  }
  return null;
}

/** Short, filesystem-safe tag identifying where a recording came from. */
export function deriveSourceTag(url: URL): string {
  const videoId = youtubeVideoId(url);
  if (videoId) {
    return videoId;
  }
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map(segment => segment.replace(/\.[a-z0-9]{2,5}$/i, ""));
  const slug = segments.slice(-2).join("-");
  const fallback = (slug || url.hostname.replace(/^www\./i, "")).replace(
    /^@/,
    "",
  );
  return sanitizeDownloadFilename(fallback).slice(0, 48) || "stream";
}

function deriveNameFromUrl(url: URL): string {
  const videoId = youtubeVideoId(url);
  if (videoId) {
    return `YouTube ${videoId}`;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const genericTail = new Set(["live", "watch", "video"]);
  const tail =
    segments.length > 1 &&
    genericTail.has(segments[segments.length - 1]!.toLowerCase())
      ? segments.slice(-2)
      : segments.slice(-1);
  const stem = tail
    .join("-")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/^@/, "");
  return stem ? decodeURIComponent(stem) : url.hostname;
}

function targetFromEntry(entry: {
  name: string;
  url: string;
  sourceTag?: string;
}): RecordingTarget {
  const parsed = parseSourceUrl(entry.url.trim());
  return {
    name: entry.name.trim() || deriveNameFromUrl(parsed),
    url: parsed.toString(),
    sourceTag:
      sanitizeDownloadFilename(entry.sourceTag?.trim() ?? "").slice(0, 48) ||
      deriveSourceTag(parsed),
  };
}

/**
 * Resolve a CLI/TUI token — built-in live-stream `id` or name, an http(s)
 * stream URL, a bare YouTube video id (live or VOD), or a target object —
 * to the URL yt-dlp should record.
 */
export function resolveRecordingTarget(
  input: RecordingTargetInput,
): RecordingTarget {
  if (typeof input !== "string") {
    const candidate = input as RecordingTarget & { id?: string };
    const sourceTag = candidate.sourceTag ?? candidate.id;
    return targetFromEntry({ ...candidate, sourceTag });
  }

  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Provide a live stream id or stream URL to record.");
  }
  if (/\s/.test(trimmed)) {
    throw new Error(`Invalid recording target: ${trimmed}`);
  }

  const builtin =
    getLiveStreamById(trimmed) ??
    getLiveStreams().find(
      entry =>
        entry.id.toLowerCase() === trimmed.toLowerCase() ||
        entry.name.toLowerCase() === trimmed.toLowerCase(),
    );
  if (builtin) {
    return targetFromEntry({
      name: builtin.name,
      url: builtin.url,
      sourceTag: builtin.id,
    });
  }

  const urlCandidate = /^(www\.|youtube\.com\/|youtu\.be\/)/i.test(trimmed)
    ? `https://${trimmed}`
    : trimmed;
  if (
    /^https?:\/\//i.test(urlCandidate) ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(urlCandidate)
  ) {
    // Non-http(s) schemes reach parseSourceUrl for a precise error message.
    return targetFromEntry({ name: "", url: urlCandidate });
  }

  if (YOUTUBE_VIDEO_ID.test(trimmed)) {
    const url = `https://www.youtube.com/watch?v=${trimmed}`;
    return targetFromEntry({ name: "", url, sourceTag: trimmed });
  }

  throw new Error(
    `Unknown live stream "${trimmed}". Pass a built-in stream id (ymc record list), a stream URL, or a YouTube video id/URL.`,
  );
}

/** `2026-12-31_233100` (UTC) — sortable and filename-safe on every OS. */
export function formatRecordingTimestamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

/**
 * Recording path (without extension), mirroring the download naming scheme:
 * `<directory>/{name} [{sourceTag}] {timestamp}`. The name/tag are sanitized
 * exactly like track downloads, so remote metadata can never escape the
 * recordings directory via `../` or path separators.
 */
export function buildRecordingBasePath(
  directory: string,
  target: RecordingTarget,
  startedAt: Date,
): string {
  const name =
    sanitizeDownloadFilename(target.name).replace(/^\.+/, "").trim() ||
    "stream";
  const tag =
    sanitizeDownloadFilename(target.sourceTag).replace(/^\.+/, "").trim() ||
    "stream";
  return path.join(
    directory,
    `${name} [${tag}] ${formatRecordingTimestamp(startedAt)}`,
  );
}

export type BuildYtDlpRecordArgsOptions = {
  url: string;
  outputBase: string;
  cookiesFile?: string;
  cookiesFromBrowser?: "chrome" | "firefox" | "edge" | "brave";
};

/**
 * yt-dlp args for an open-ended live recording. The output template always
 * ends in `.%(ext)s` so yt-dlp picks the container matching the actual
 * stream (mp3 for radio, m4a/opus for YouTube) instead of forcing one.
 */
export function buildYtDlpRecordArgs(
  options: BuildYtDlpRecordArgsOptions,
): string[] {
  const args = [
    "--no-playlist",
    "--quiet",
    "--no-warnings",
    "--js-runtimes",
    "node",
    "-f",
    "bestaudio/best",
    "--output",
    // yt-dlp treats --output as a template; a literal "%" in a stream name
    // (e.g. "100% Live") would otherwise break the template expansion.
    `${options.outputBase.replace(/%/g, "%%")}.%(ext)s`,
  ];
  appendYtDlpCookieArgs(args, {
    cookiesFile: options.cookiesFile,
    cookiesFromBrowser: options.cookiesFromBrowser,
  });
  args.push(options.url);
  return args;
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot < 0 ? "" : fileName.slice(dot + 1).toLowerCase();
}

function recordingFilesIn(directory: string, baseName: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }
  return entries
    .filter(name => name.startsWith(`${baseName}.`))
    .map(name => path.join(directory, name));
}

/**
 * Find the file yt-dlp actually produced for a recording base path. A lone
 * `.part` file (yt-dlp killed before it could finalize, e.g. on Windows
 * where SIGINT cannot reach the Python process) is renamed to its final
 * name so the captured bytes stay playable.
 */
export function resolveRecordedFilePath(outputBase: string): string | null {
  const directory = path.dirname(outputBase);
  const baseName = path.basename(outputBase);
  const candidates = recordingFilesIn(directory, baseName).filter(
    file =>
      !file.endsWith(".part") &&
      !path.basename(file).includes(".part-") &&
      !file.endsWith(".source"),
  );
  if (candidates.length > 0) {
    return candidates.toSorted((a, b) => {
      const rank = (file: string): number => {
        const index = (PREFERRED_AUDIO_EXTENSIONS as readonly string[]).indexOf(
          extensionOf(path.basename(file)),
        );
        return index < 0 ? PREFERRED_AUDIO_EXTENSIONS.length : index;
      };
      return rank(a) - rank(b) || a.localeCompare(b);
    })[0]!;
  }

  const part = recordingFilesIn(directory, baseName).find(file =>
    file.endsWith(".part"),
  );
  if (part) {
    const finalized = part.slice(0, -".part".length);
    try {
      if (!existsSync(finalized)) {
        renameSync(part, finalized);
      }
      return finalized;
    } catch {
      return part;
    }
  }
  return null;
}

/** Remove every file belonging to one recording (final, `.part`, fragments). */
export function deleteRecordingFiles(outputBase: string): void {
  const directory = path.dirname(outputBase);
  const baseName = path.basename(outputBase);
  for (const file of recordingFilesIn(directory, baseName)) {
    try {
      unlinkSync(file);
    } catch {
      // Best-effort cleanup
    }
  }
}

type ActiveRecording = {
  info: RecordingInfo;
  child: SpawnedProcessLike;
  startedMs: number;
  stderrTail: string;
  stdoutTail: string;
  finished: boolean;
  stopRequested: boolean;
  cancelRequested: boolean;
  spawnError: Error | null;
  stopPromise: Promise<RecordingResult> | null;
  durationTimer: ReturnType<typeof setTimeout> | null;
  resolveDone: (result: RecordingResult) => void;
  done: Promise<RecordingResult>;
};

export class LiveRecordingService {
  private active: ActiveRecording | null = null;
  private lastResult: RecordingResult | null = null;
  private readonly spawnProcess: SpawnProcessFn;
  private readonly stopGraceMs: number;
  private readonly exitCleanupHandler: (() => void) | null;

  constructor(options: LiveRecordingServiceOptions = {}) {
    this.directoryOption = options.directory;
    this.enabledOption = options.enabled;
    this.cookiesFileOption = options.cookiesFile;
    this.cookiesFromBrowserOption = options.cookiesFromBrowser;
    this.spawnProcess = options.spawnProcess ?? defaultSpawnProcess;
    this.stopGraceMs =
      options.stopGraceMs && options.stopGraceMs > 0
        ? options.stopGraceMs
        : DEFAULT_STOP_GRACE_MS;
    this.exitCleanupHandler = options.registerExitCleanup
      ? (): void => {
          this.killActiveProcessHard();
        }
      : null;
    if (this.exitCleanupHandler) {
      process.once("exit", this.exitCleanupHandler);
    }
  }

  isRecording(): boolean {
    return this.active !== null;
  }

  getActiveRecording(): RecordingInfo | null {
    return this.active ? { ...this.active.info } : null;
  }

  getLastRecording(): RecordingResult | null {
    return this.lastResult;
  }

  resolveRecordingsDirectory(override?: string): string {
    const configured =
      override?.trim() ||
      this.configuredDirectory() ||
      (this.configuredDownloadDirectory()
        ? path.join(this.configuredDownloadDirectory()!, "recordings")
        : path.join(CONFIG_DIR, "recordings"));
    const directory = normalizeDownloadDirectory(configured);
    mkdirSync(directory, { recursive: true });
    return directory;
  }

  private configuredDirectory(): string | undefined {
    return this.directoryOption ?? getConfigService().get("recordingDirectory");
  }

  private configuredDownloadDirectory(): string | undefined {
    return getConfigService().get("downloadDirectory")?.trim() || undefined;
  }

  private readonly directoryOption: string | undefined;

  async start(
    input: RecordingTargetInput,
    options: StartRecordingOptions = {},
  ): Promise<RecordingSession> {
    if (this.active) {
      throw new Error(
        "A live recording is already in progress. Stop it before starting another.",
      );
    }
    const configuredMaxMinutes = normalizeRecordingMaxMinutes(
      getConfigService().get("recordingMaxMinutes"),
    );
    const durationSeconds =
      options.durationSeconds ??
      (configuredMaxMinutes > 0 ? configuredMaxMinutes * 60 : undefined);

    if (durationSeconds !== undefined) {
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error(
          "Recording duration must be a positive number of seconds.",
        );
      }
    }

    const enabled =
      this.enabledOption ?? getConfigService().get("recordingsEnabled") ?? true;
    if (!enabled) {
      throw new Error(
        "Live recordings are disabled. Set recordingsEnabled to true in config.json to enable them.",
      );
    }

    const resolved = resolveRecordingTarget(input);
    const target: RecordingTarget = options.name?.trim()
      ? { ...resolved, name: options.name.trim() }
      : resolved;
    const directory = this.resolveRecordingsDirectory(options.directory);
    const startedAt = new Date();
    const outputBase = buildRecordingBasePath(directory, target, startedAt);
    const config = getConfigService();
    const args = buildYtDlpRecordArgs({
      url: target.url,
      outputBase,
      cookiesFile: this.cookiesFileOption ?? config.get("cookiesFile"),
      cookiesFromBrowser:
        this.cookiesFromBrowserOption ?? config.get("cookiesFromBrowser"),
    });

    let child: SpawnedProcessLike;
    try {
      child = this.spawnProcess("yt-dlp", args);
    } catch (error) {
      throw new Error(
        `Failed to start yt-dlp: ${error instanceof Error ? error.message : String(error)}. Install yt-dlp and ensure it is in PATH.`,
      );
    }

    let resolveDone: (result: RecordingResult) => void = () => {};
    const done = new Promise<RecordingResult>(resolve => {
      resolveDone = resolve;
    });
    const info: RecordingInfo = {
      name: target.name,
      url: target.url,
      sourceTag: target.sourceTag,
      outputDirectory: directory,
      outputBase,
      startedAt: startedAt.toISOString(),
      pid: child.pid,
    };
    const active: ActiveRecording = {
      info,
      child,
      startedMs: startedAt.getTime(),
      stderrTail: "",
      stdoutTail: "",
      finished: false,
      stopRequested: false,
      cancelRequested: false,
      spawnError: null,
      stopPromise: null,
      durationTimer: null,
      resolveDone,
      done,
    };
    this.active = active;

    child.stderr?.on("data", chunk => {
      active.stderrTail = (active.stderrTail + String(chunk)).slice(
        -STDERR_TAIL_CHARS,
      );
    });
    child.stdout?.on("data", chunk => {
      active.stdoutTail = (active.stdoutTail + String(chunk)).slice(
        -STDERR_TAIL_CHARS,
      );
    });
    child.on("error", error => {
      active.spawnError = error;
      this.finish(active, null, null);
    });
    child.on("exit", (code, signal) => {
      this.finish(active, code, signal);
    });

    if (durationSeconds !== undefined) {
      active.durationTimer = setTimeout(() => {
        void this.stop();
      }, durationSeconds * 1000);
      active.durationTimer.unref?.();
    }

    logger.info("LiveRecordingService", "Started live recording", {
      name: target.name,
      url: target.url,
      outputBase,
      pid: child.pid,
    });
    return { ...info, done };
  }

  /**
   * Gracefully stop the active recording: SIGINT first so yt-dlp can
   * finalize the file, then SIGTERM/SIGKILL if it does not exit. Resolves
   * with the final result, or `null` when nothing was recording.
   */
  async stop(): Promise<RecordingResult | null> {
    return this.requestStop(false);
  }

  /**
   * Stop like `stop()`, but discard everything captured for this recording
   * (final file, `.part` remainder, and fragments are deleted).
   */
  async cancel(): Promise<RecordingResult | null> {
    return this.requestStop(true);
  }

  private async requestStop(cancel: boolean): Promise<RecordingResult | null> {
    const active = this.active;
    if (!active) {
      return null;
    }
    if (cancel) {
      active.cancelRequested = true;
    }
    if (active.stopPromise) {
      return active.stopPromise;
    }
    active.stopRequested = true;
    active.stopPromise = (async (): Promise<RecordingResult> => {
      for (const signal of ["SIGINT", "SIGTERM", "SIGKILL"] as const) {
        if (active.finished) {
          break;
        }
        this.signalChild(active, signal);
        const exited = await Promise.race([
          active.done.then(() => true),
          this.sleep(this.stopGraceMs).then(() => false),
        ]);
        if (exited || active.finished) {
          break;
        }
      }
      if (!active.finished) {
        this.finish(active, null, "SIGKILL");
      }
      return active.done;
    })();
    return active.stopPromise;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => {
      setTimeout(resolve, ms);
    });
  }

  private signalChild(active: ActiveRecording, signal: string): void {
    try {
      if (
        signal === "SIGKILL" &&
        process.platform === "win32" &&
        active.child.pid
      ) {
        spawnSync("taskkill", ["/F", "/T", "/PID", String(active.child.pid)], {
          stdio: "ignore",
          windowsHide: true,
          timeout: 5000,
        });
        return;
      }
      active.child.kill(signal);
    } catch (error) {
      logger.warn("LiveRecordingService", "Failed to signal yt-dlp process", {
        signal,
        pid: active.child.pid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private killActiveProcessHard(): void {
    const active = this.active;
    if (!active || active.finished) {
      return;
    }
    try {
      active.child.kill("SIGKILL");
    } catch {
      // Process is exiting; nothing else can be done synchronously.
    }
  }

  private finish(
    active: ActiveRecording,
    exitCode: number | null,
    signal: string | null,
  ): void {
    if (active.finished) {
      return;
    }
    active.finished = true;
    if (active.durationTimer) {
      clearTimeout(active.durationTimer);
      active.durationTimer = null;
    }

    let filePath: string | null = null;
    let bytes = 0;
    if (active.cancelRequested) {
      deleteRecordingFiles(active.info.outputBase);
    } else {
      filePath = resolveRecordedFilePath(active.info.outputBase);
      if (filePath) {
        try {
          bytes = statSync(filePath).size;
        } catch {
          bytes = 0;
        }
      }
    }

    let status: RecordingStatus;
    let error: string | undefined;
    if (active.cancelRequested) {
      status = "cancelled";
    } else if (active.spawnError) {
      status = "error";
      error =
        `Failed to start yt-dlp: ${active.spawnError.message}. ` +
        "Install yt-dlp and ensure it is in PATH.";
    } else if (exitCode === 0) {
      status = "finished";
    } else if (active.stopRequested && filePath) {
      // User asked to stop and yt-dlp exited the hard way (e.g. SIGKILL
      // after ignoring SIGINT); the captured file was still salvaged.
      status = "finished";
    } else {
      status = "error";
      const detail =
        active.stderrTail.trim() ||
        active.stdoutTail.trim() ||
        `yt-dlp exited with code ${exitCode}` +
          (signal ? ` (signal ${signal})` : "");
      error = formatPlaybackErrorMessage(new Error(detail), {
        knownYouTubeSource: active.info.url.includes("youtube"),
      });
      if (error === detail && isYouTubeBotCheckError(detail)) {
        error = `${detail} ${COOKIES_BOT_HINT}`;
      }
    }

    const stoppedAt = new Date();
    const result: RecordingResult = {
      status,
      name: active.info.name,
      url: active.info.url,
      outputDirectory: active.info.outputDirectory,
      outputPath: active.info.outputBase,
      filePath,
      bytes,
      durationSeconds: Math.max(
        0,
        Math.round(((stoppedAt.getTime() - active.startedMs) / 1000) * 10) / 10,
      ),
      exitCode,
      signal,
      ...(error ? { error } : {}),
      startedAt: active.info.startedAt,
      stoppedAt: stoppedAt.toISOString(),
    };
    this.lastResult = result;
    if (this.active === active) {
      this.active = null;
    }

    if (status === "finished") {
      logger.info("LiveRecordingService", "Live recording finished", {
        name: result.name,
        filePath: result.filePath,
        bytes: result.bytes,
      });
    } else if (status === "cancelled") {
      logger.info("LiveRecordingService", "Live recording cancelled", {
        name: result.name,
      });
    } else {
      logger.warn("LiveRecordingService", "Live recording failed", {
        name: result.name,
        error: result.error,
      });
    }
    active.resolveDone(result);
  }

  private readonly enabledOption: boolean | undefined;
  private readonly cookiesFileOption: string | undefined;
  private readonly cookiesFromBrowserOption:
    "chrome" | "firefox" | "edge" | "brave" | undefined;
}

let liveRecordingServiceInstance: LiveRecordingService | null = null;

export function getLiveRecordingService(): LiveRecordingService {
  if (!liveRecordingServiceInstance) {
    liveRecordingServiceInstance = new LiveRecordingService({
      registerExitCleanup: true,
    });
  }
  return liveRecordingServiceInstance;
}

export function resetLiveRecordingServiceForTests(): void {
  if (liveRecordingServiceInstance?.isRecording()) {
    void liveRecordingServiceInstance.cancel();
  }
  liveRecordingServiceInstance = null;
}
