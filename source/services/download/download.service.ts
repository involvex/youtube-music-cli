import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { DownloadFormat } from "../../types/config.types.ts";
import {
  normalizeDownloadFormat,
  normalizeRecordingMaxMinutes,
} from "../../types/config.types.ts";
import type {
  Playlist,
  SearchResult,
  Track,
} from "../../types/youtube-music.types.ts";
import {
  ensureDownloadDirectory,
  formatRecordingTimestamp,
} from "../../utils/download-path.ts";
import {
  extractYoutubeVideoId,
  getRecordingDestinationPath,
  getTrackDestinationPath,
  upsertDownloadsIndexEntry,
} from "../../utils/local-track.ts";
import { getConfigService } from "../config/config.service.ts";
import { logger } from "../logger/logger.service.ts";
import { appendYtDlpCookieArgs } from "../player/ytdl-cookies.ts";
import { getMusicService } from "../youtube-music/api.ts";

export type DownloadResult = {
  downloaded: number;
  skipped: number;
  failed: number;
  cancelled: number;
  errors: string[];
};

type DownloadTarget = {
  name: string;
  tracks: Track[];
};

export type DownloadProgressPhase =
  "start" | "done" | "skip" | "fail" | "cancel";

export type DownloadProgressInfo = {
  current: number;
  total: number;
  track: Track;
  phase: DownloadProgressPhase;
  error?: string;
};

export type DownloadTracksOptions = {
  onProgress?: (info: DownloadProgressInfo) => void;
  signal?: AbortSignal;
  /** Per-batch format override (download queue snapshot); config otherwise. */
  format?: DownloadFormat;
};

export type RecordingStopReason =
  "user" | "cap" | "track-change" | "exit" | "error";

export type RecordingTarget = {
  url: string;
  title: string;
  id: string;
};

export type RecordingStatus = {
  isRecording: boolean;
  startedAt: number | null;
  title: string | null;
  sourceId: string | null;
  url: string | null;
  outputPath: string | null;
  maxMinutes: number;
};

export type RecordingResult = {
  outputPath: string | null;
  stoppedBy: RecordingStopReason;
  error?: string;
};

export type StartRecordingOptions = {
  maxMinutes?: number;
};

export class DownloadCancelledError extends Error {
  constructor(message = "Download cancelled.") {
    super(message);
    this.name = "DownloadCancelledError";
  }
}

export function isDownloadCancelledError(error: unknown): boolean {
  if (error instanceof DownloadCancelledError) {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

function killChildProcess(child: ChildProcess): void {
  if (!child.pid) {
    return;
  }

  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 5000,
      });
      return;
    }

    child.kill("SIGTERM");
  } catch (error) {
    logger.warn("DownloadService", "Failed to kill child process", {
      pid: child.pid,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function unlinkIfExists(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup
  }
}

export type FfmpegConvertArgsOptions = {
  format: DownloadFormat;
  sourcePath: string;
  destinationPath: string;
  metadataArgs: string[];
  coverPath?: string;
  /** Base64 `METADATA_BLOCK_PICTURE` for OGG/Vorbis (see below). */
  oggCoverPictureBase64?: string;
};

/**
 * ffmpeg args for one downloaded source file.
 * - `mp3`: libmp3lame VBR (`-q:a 2`), ID3 tags, cover as attached pic.
 * - `m4a`: AAC 192k, MP4 tags, cover as attached pic.
 * - `flac`: lossless FLAC (no bitrate cap), Vorbis comments, cover as attached pic.
 * - `ogg`: Vorbis (`-q:a 6`), Vorbis comments. ffmpeg's ogg muxer rejects
 *   video streams entirely, so the cover travels as a base64
 *   `METADATA_BLOCK_PICTURE` comment instead of an attached-pic stream.
 */
export function buildFfmpegConvertArgs(
  options: FfmpegConvertArgsOptions,
): string[] {
  const {
    format,
    sourcePath,
    destinationPath,
    metadataArgs,
    coverPath,
    oggCoverPictureBase64,
  } = options;
  const args = ["-y", "-i", sourcePath];
  const embedCoverStream = format !== "ogg" && Boolean(coverPath);
  if (embedCoverStream) {
    args.push("-i", coverPath!, "-map", "0:a:0", "-map", "1:v:0");
  } else {
    args.push("-map", "0:a:0", "-vn");
  }

  switch (format) {
    case "mp3":
      args.push("-codec:a", "libmp3lame", "-q:a", "2", ...metadataArgs);
      break;
    case "m4a":
      args.push("-codec:a", "aac", "-b:a", "192k", ...metadataArgs);
      break;
    case "flac":
      args.push("-codec:a", "flac", ...metadataArgs);
      break;
    case "ogg":
      args.push("-codec:a", "libvorbis", "-q:a", "6", ...metadataArgs);
      if (oggCoverPictureBase64) {
        args.push(
          "-metadata",
          `METADATA_BLOCK_PICTURE=${oggCoverPictureBase64}`,
        );
      }
      break;
    default: {
      const exhaustive: never = format;
      throw new Error(`Unsupported download format: ${String(exhaustive)}`);
    }
  }

  if (embedCoverStream) {
    args.push("-codec:v", "mjpeg", "-disposition:v:0", "attached_pic");
    if (format === "mp3" || format === "flac") {
      args.push(
        "-metadata:s:v",
        "title=Album cover",
        "-metadata:s:v",
        "comment=Cover (front)",
      );
    }
  }

  args.push(destinationPath);
  return args;
}

function readJpegDimensions(
  bytes: Buffer,
): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 9 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    // Standalone markers (TEM, RST0-7, SOI, EOI) carry no segment length.
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= bytes.length) return null;
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) return null;
    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isStartOfFrame) {
      if (segmentLength < 7 || offset + 2 + segmentLength > bytes.length) {
        return null;
      }
      const height = bytes.readUInt16BE(offset + 5);
      const width = bytes.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + segmentLength;
  }
  return null;
}

function readPngDimensions(
  bytes: Buffer,
): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((byte, i) => bytes[i] !== byte)) {
    return null;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Build the base64 FLAC PICTURE block (front cover) Vorbis comments expect.
 * Returns null for unsupported/corrupt artwork — callers then skip the cover
 * instead of failing the whole download.
 */
export function buildOggCoverPictureBase64(coverBytes: Buffer): string | null {
  let mime: string;
  let dimensions: { width: number; height: number } | null;
  if (coverBytes[0] === 0xff && coverBytes[1] === 0xd8) {
    mime = "image/jpeg";
    dimensions = readJpegDimensions(coverBytes);
  } else {
    mime = "image/png";
    dimensions = readPngDimensions(coverBytes);
  }
  if (!dimensions) return null;

  const uint32 = (value: number): Buffer => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(value >>> 0, 0);
    return buffer;
  };
  const mimeBytes = Buffer.from(mime, "ascii");
  const picture = Buffer.concat([
    uint32(3),
    uint32(mimeBytes.length),
    mimeBytes,
    uint32(0),
    uint32(dimensions.width),
    uint32(dimensions.height),
    uint32(24),
    uint32(0),
    uint32(coverBytes.length),
    coverBytes,
  ]);
  return picture.toString("base64");
}

class DownloadService {
  private ffmpegChecked = false;
  private ffmpegAvailable = false;
  private activeController: AbortController | null = null;
  private activeChild: ChildProcess | null = null;
  private recordingController: AbortController | null = null;
  private recordingChild: ChildProcess | null = null;
  private recordingPromise: Promise<RecordingResult> | null = null;
  private recordingCapTimer: ReturnType<typeof setTimeout> | null = null;
  private recordingStopReason: RecordingStopReason = "user";
  private recordingStartedAt: number | null = null;
  private recordingTitle: string | null = null;
  private recordingSourceId: string | null = null;
  private recordingUrl: string | null = null;
  private recordingOutputPath: string | null = null;
  private recordingMaxMinutes = 0;
  private readonly config = getConfigService();
  private readonly musicService = getMusicService();

  getConfig() {
    return {
      enabled: this.config.get("downloadsEnabled") ?? false,
      directory: this.config.get("downloadDirectory") ?? "",
      format: normalizeDownloadFormat(this.config.get("downloadFormat")),
    };
  }

  isDownloading(): boolean {
    return this.activeController !== null;
  }

  /**
   * Abort the in-flight batch. Returns true when a batch was running.
   */
  cancel(): boolean {
    if (!this.activeController) {
      return false;
    }

    this.activeController.abort();
    if (this.activeChild) {
      killChildProcess(this.activeChild);
      this.activeChild = null;
    }
    return true;
  }

  isRecording(): boolean {
    return this.recordingController !== null;
  }

  getRecordingStatus(): RecordingStatus {
    return {
      isRecording: this.isRecording(),
      startedAt: this.recordingStartedAt,
      title: this.recordingTitle,
      sourceId: this.recordingSourceId,
      url: this.recordingUrl,
      outputPath: this.recordingOutputPath,
      maxMinutes: this.recordingMaxMinutes,
    };
  }

  /**
   * Start capturing a live/radio URL. Returns once the session is marked
   * active; capture continues until stopRecording / cap / process kill.
   */
  async startRecording(
    target: RecordingTarget,
    options: StartRecordingOptions = {},
  ): Promise<void> {
    if (this.recordingController) {
      throw new Error("A recording is already in progress.");
    }

    const url = target.url.trim();
    if (!url) {
      throw new Error("Recording URL cannot be empty.");
    }

    const { enabled, directory, format } = this.getConfig();
    if (!enabled) {
      throw new Error(
        "Downloads are disabled. Enable Download Feature in Settings, then retry.",
      );
    }
    if (!directory) {
      throw new Error(
        "No download directory configured. Set Download Directory in Settings.",
      );
    }

    const downloadDirectory = ensureDownloadDirectory(directory);
    mkdirSync(path.join(downloadDirectory, "Recordings"), { recursive: true });

    const timestamp = formatRecordingTimestamp();
    const outputPath = getRecordingDestinationPath(
      target.title,
      target.id,
      downloadDirectory,
      format,
      timestamp,
    );
    mkdirSync(path.dirname(outputPath), { recursive: true });

    const maxMinutes = normalizeRecordingMaxMinutes(
      options.maxMinutes ?? this.config.get("recordingMaxMinutes"),
    );

    const controller = new AbortController();
    this.recordingController = controller;
    this.recordingStopReason = "user";
    this.recordingStartedAt = Date.now();
    this.recordingTitle = target.title;
    this.recordingSourceId = target.id;
    this.recordingUrl = url;
    this.recordingOutputPath = outputPath;
    this.recordingMaxMinutes = maxMinutes;

    if (maxMinutes > 0) {
      this.recordingCapTimer = setTimeout(() => {
        void this.stopRecording("cap");
      }, maxMinutes * 60_000);
    }

    this.recordingPromise = this.runRecordingSession(
      url,
      outputPath,
      format,
      controller.signal,
    );

    logger.info("DownloadService", "Recording started", {
      id: target.id,
      title: target.title,
      outputPath,
      maxMinutes,
    });
  }

  async stopRecording(
    reason: RecordingStopReason = "user",
  ): Promise<RecordingResult | null> {
    if (!this.recordingController || !this.recordingPromise) {
      return null;
    }

    this.recordingStopReason = reason;
    this.clearRecordingCapTimer();
    this.recordingController.abort();
    if (this.recordingChild) {
      killChildProcess(this.recordingChild);
      this.recordingChild = null;
    }

    try {
      return await this.recordingPromise;
    } finally {
      this.resetRecordingState();
    }
  }

  /** Immediate kill for process-exit paths that cannot await finalize. */
  stopRecordingSync(reason: RecordingStopReason = "exit"): void {
    if (!this.recordingController) {
      return;
    }
    this.recordingStopReason = reason;
    this.clearRecordingCapTimer();
    this.recordingController.abort();
    if (this.recordingChild) {
      killChildProcess(this.recordingChild);
      this.recordingChild = null;
    }
    this.finalizeRecordingFileBestEffort();
    this.resetRecordingState();
  }

  async stopRecordingIfSourceChanged(
    nextSourceId: string | null,
  ): Promise<RecordingResult | null> {
    if (!this.isRecording()) {
      return null;
    }
    if (nextSourceId && nextSourceId === this.recordingSourceId) {
      return null;
    }
    return this.stopRecording("track-change");
  }

  async waitForRecordingEnd(): Promise<RecordingResult | null> {
    if (!this.recordingPromise) {
      return null;
    }
    try {
      return await this.recordingPromise;
    } finally {
      this.resetRecordingState();
    }
  }

  async resolveSearchTarget(result: SearchResult): Promise<DownloadTarget> {
    if (result.type === "song") {
      const track = result.data as Track;
      return { name: track.title, tracks: [track] };
    }

    if (result.type === "artist") {
      const artistName =
        "name" in result.data ? (result.data as { name: string }).name : "";
      if (!artistName) {
        throw new Error("Artist name is missing.");
      }

      const response = await this.musicService.search(artistName, {
        type: "songs",
        limit: 25,
      });
      const tracks = response.results
        .filter(row => row.type === "song")
        .map(row => row.data as Track);

      return { name: artistName, tracks: this.uniqueTracks(tracks) };
    }

    if (result.type === "playlist") {
      const playlistInfo = result.data as {
        playlistId?: string;
        name?: string;
      };
      if (!playlistInfo.playlistId) {
        throw new Error("Playlist id is missing.");
      }

      const playlist = await this.musicService.getPlaylist(
        playlistInfo.playlistId,
      );
      return {
        name: playlist.name || playlistInfo.name || "playlist",
        tracks: this.uniqueTracks(playlist.tracks),
      };
    }

    throw new Error(
      "Downloads are supported for songs, artists, and playlists.",
    );
  }

  resolvePlaylistTarget(playlist: Playlist): DownloadTarget {
    return {
      name: playlist.name,
      tracks: this.uniqueTracks(playlist.tracks),
    };
  }

  /**
   * Resolve a CLI/input token as a video id, YouTube URL, or saved local playlist id.
   * Local playlists are checked first so playlist ids never hit getTrack / the network.
   */
  async resolveDownloadInput(input: string): Promise<DownloadTarget> {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error("Provide a video id, YouTube URL, or saved playlist id.");
    }

    const playlists = this.config.get("playlists") ?? [];
    const playlist = playlists.find(row => row.playlistId === trimmed);
    if (playlist) {
      return this.resolvePlaylistTarget(playlist);
    }

    const track = await this.musicService.getTrack(trimmed);
    if (track) {
      return { name: track.title, tracks: [track] };
    }

    throw new Error(
      `Could not resolve "${trimmed}" as a video id, YouTube URL, or saved playlist id.`,
    );
  }

  async downloadTracks(
    tracks: Track[],
    options: DownloadTracksOptions = {},
  ): Promise<DownloadResult> {
    if (this.activeController) {
      throw new Error(
        "A download is already in progress. Press Shift+D again to cancel.",
      );
    }

    const { directory: configuredDirectory, format: configuredFormat } =
      this.getConfig();
    const format = options.format
      ? normalizeDownloadFormat(options.format)
      : configuredFormat;
    if (!configuredDirectory) {
      throw new Error("No download directory configured.");
    }

    const directory = ensureDownloadDirectory(configuredDirectory);
    await this.ensureFfmpeg();

    const controller = new AbortController();
    this.activeController = controller;
    const externalSignal = options.signal;
    const onExternalAbort = (): void => {
      controller.abort();
      if (this.activeChild) {
        killChildProcess(this.activeChild);
        this.activeChild = null;
      }
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, {
          once: true,
        });
      }
    }

    const result: DownloadResult = {
      downloaded: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      errors: [],
    };
    const total = tracks.length;
    const { onProgress } = options;
    const signal = controller.signal;

    try {
      for (let index = 0; index < tracks.length; index++) {
        if (signal.aborted) {
          result.cancelled += tracks.length - index;
          break;
        }

        const track = tracks[index]!;
        const current = index + 1;
        const destination = getTrackDestinationPath(track, directory, format);
        const tempSource = `${destination}.source`;
        const tempCover = `${destination}.cover.jpg`;
        let removeSource = false;
        try {
          logger.info("DownloadService", "Starting track download", {
            videoId: track.videoId,
            title: track.title,
          });
          onProgress?.({ current, total, track, phase: "start" });
          mkdirSync(path.dirname(destination), { recursive: true });
          if (existsSync(destination)) {
            upsertDownloadsIndexEntry(track.videoId, destination, format);
            result.skipped++;
            onProgress?.({ current, total, track, phase: "skip" });
            logger.debug("DownloadService", "Skipping existing file", {
              destination,
            });
            continue;
          }

          await this.acquireAudioSource(track.videoId, tempSource, signal);
          this.throwIfAborted(signal);

          const hasCover = await this.downloadCoverArt(
            track.videoId,
            tempCover,
            signal,
          );
          this.throwIfAborted(signal);

          await this.convertAudio(
            tempSource,
            destination,
            format,
            track,
            hasCover ? tempCover : undefined,
            signal,
          );
          upsertDownloadsIndexEntry(track.videoId, destination, format);
          result.downloaded++;
          removeSource = true;
          onProgress?.({ current, total, track, phase: "done" });
          logger.info("DownloadService", "Track download complete", {
            videoId: track.videoId,
            destination,
          });
        } catch (error) {
          if (isDownloadCancelledError(error) || signal.aborted) {
            result.cancelled += tracks.length - index;
            onProgress?.({
              current,
              total,
              track,
              phase: "cancel",
              error: "Cancelled",
            });
            logger.info("DownloadService", "Download batch cancelled", {
              videoId: track.videoId,
              title: track.title,
            });
            break;
          }

          result.failed++;
          const message =
            error instanceof Error ? error.message : "Unknown download failure";
          result.errors.push(message);
          onProgress?.({
            current,
            total,
            track,
            phase: "fail",
            error: message,
          });
          logger.error("DownloadService", "Track download failed", {
            videoId: track.videoId,
            title: track.title,
            error: message,
          });
        } finally {
          unlinkIfExists(tempCover);
          if (removeSource) {
            unlinkIfExists(tempSource);
          }
        }
      }

      return result;
    } finally {
      externalSignal?.removeEventListener("abort", onExternalAbort);
      this.activeChild = null;
      this.activeController = null;
    }
  }

  private throwIfAborted(signal: AbortSignal): void {
    if (signal.aborted) {
      throw new DownloadCancelledError();
    }
  }

  private uniqueTracks(tracks: Track[]): Track[] {
    const seen = new Set<string>();
    const unique: Track[] = [];
    for (const track of tracks) {
      if (!track?.videoId || seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      unique.push(track);
    }

    return unique;
  }

  /**
   * Prefer yt-dlp (same dependency as playback), then in-process stream URL
   * extraction, then mpv --stream-record.
   * yt-dlp supports resume via --continue; stream/mpv paths restart from scratch.
   */
  private async acquireAudioSource(
    videoId: string,
    tempSource: string,
    signal: AbortSignal,
  ): Promise<void> {
    const errors: string[] = [];
    this.throwIfAborted(signal);

    try {
      logger.debug("DownloadService", "Attempting yt-dlp download", {
        videoId,
      });
      await this.recordViaYtDlp(videoId, tempSource, signal);
      logger.info("DownloadService", "Downloaded via yt-dlp", { videoId });
      return;
    } catch (ytdlpError) {
      if (isDownloadCancelledError(ytdlpError) || signal.aborted) {
        throw new DownloadCancelledError();
      }
      const message =
        ytdlpError instanceof Error ? ytdlpError.message : String(ytdlpError);
      errors.push(`yt-dlp: ${message}`);
      logger.warn(
        "DownloadService",
        "yt-dlp download failed, trying stream URL extraction",
        { videoId, error: message },
      );
    }

    this.throwIfAborted(signal);

    // Stream/mpv cannot resume partial yt-dlp bytes — start those fallbacks clean.
    unlinkIfExists(tempSource);

    try {
      logger.debug("DownloadService", "Attempting stream URL extraction", {
        videoId,
      });
      const streamUrl = await this.musicService.getStreamUrl(videoId);
      this.throwIfAborted(signal);
      const audioBuffer = await this.fetchAudio(streamUrl, signal);
      writeFileSync(tempSource, audioBuffer);
      logger.info("DownloadService", "Downloaded via stream URL", { videoId });
      return;
    } catch (streamError) {
      if (isDownloadCancelledError(streamError) || signal.aborted) {
        throw new DownloadCancelledError();
      }
      const message =
        streamError instanceof Error
          ? streamError.message
          : String(streamError);
      errors.push(`stream: ${message}`);
      logger.warn(
        "DownloadService",
        "Stream URL extraction failed, falling back to mpv recording",
        { videoId, error: message },
      );
    }

    this.throwIfAborted(signal);
    unlinkIfExists(tempSource);

    try {
      await this.recordViaMpv(videoId, tempSource, signal);
      logger.info("DownloadService", "Downloaded via mpv recording", {
        videoId,
      });
      return;
    } catch (mpvError) {
      if (isDownloadCancelledError(mpvError) || signal.aborted) {
        throw new DownloadCancelledError();
      }
      const message =
        mpvError instanceof Error ? mpvError.message : String(mpvError);
      errors.push(`mpv: ${message}`);
    }

    throw new Error(
      `Download failed. Install or update yt-dlp and ffmpeg, then retry. (${errors.join(
        "; ",
      )})`,
    );
  }

  private async fetchAudio(url: string, signal: AbortSignal): Promise<Buffer> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Error(`Failed to fetch audio stream (${response.status}).`);
    }

    const audio = await response.arrayBuffer();
    return Buffer.from(audio);
  }

  private async ensureFfmpeg(): Promise<void> {
    if (this.ffmpegChecked) {
      if (!this.ffmpegAvailable) {
        throw new Error(
          "ffmpeg is required for downloads. Install ffmpeg and ensure it is available in PATH.",
        );
      }
      return;
    }

    this.ffmpegChecked = true;
    try {
      await this.runProcess("ffmpeg", ["-version"]);
      this.ffmpegAvailable = true;
    } catch {
      this.ffmpegAvailable = false;
      throw new Error(
        "ffmpeg is required for downloads. Install ffmpeg and ensure it is available in PATH.",
      );
    }
  }

  private async convertAudio(
    sourcePath: string,
    destinationPath: string,
    format: DownloadFormat,
    track: Track,
    coverPath: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const metadataArgs = this.buildMetadataArgs(track);
    let oggCoverPictureBase64: string | undefined;
    if (format === "ogg" && coverPath) {
      try {
        oggCoverPictureBase64 =
          buildOggCoverPictureBase64(readFileSync(coverPath)) ?? undefined;
      } catch {
        // Artwork is best-effort for OGG: never fail the download over it.
        oggCoverPictureBase64 = undefined;
      }
    }

    const args = buildFfmpegConvertArgs({
      format,
      sourcePath,
      destinationPath,
      metadataArgs,
      coverPath,
      oggCoverPictureBase64,
    });
    await this.runProcess("ffmpeg", args, signal);
  }

  private buildMetadataArgs(track: Track): string[] {
    const artist =
      track.artists
        .map(row => row.name)
        .filter(Boolean)
        .join(", ") || "Unknown Artist";
    const album = track.album?.name || "Singles";
    return [
      "-metadata",
      `title=${track.title}`,
      "-metadata",
      `artist=${artist}`,
      "-metadata",
      `album=${album}`,
    ];
  }

  private async runProcess(
    command: string,
    args: string[],
    signal?: AbortSignal,
  ): Promise<{ stdout: string; stderr: string }> {
    if (signal?.aborted) {
      throw new DownloadCancelledError();
    }

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DownloadCancelledError());
        return;
      }

      const child = spawn(command, args, { windowsHide: true });
      this.activeChild = child;
      let stderr = "";
      let stdout = "";

      const onAbort = (): void => {
        killChildProcess(child);
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      child.stderr?.on("data", chunk => {
        stderr += String(chunk);
      });
      child.stdout?.on("data", chunk => {
        stdout += String(chunk);
      });
      child.on("error", error => {
        signal?.removeEventListener("abort", onAbort);
        if (this.activeChild === child) {
          this.activeChild = null;
        }
        reject(error);
      });
      child.on("exit", code => {
        signal?.removeEventListener("abort", onAbort);
        if (this.activeChild === child) {
          this.activeChild = null;
        }

        if (signal?.aborted) {
          reject(new DownloadCancelledError());
          return;
        }

        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }

        reject(
          new Error(
            (stderr || stdout).trim() || `${command} exited with code ${code}`,
          ),
        );
      });
    });
  }

  private async recordViaYtDlp(
    videoId: string,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<void> {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const config = getConfigService();
    const ytdlpArgs = [
      "--no-playlist",
      "--quiet",
      "--no-warnings",
      "--continue",
      "--js-runtimes",
      "node",
      "-f",
      "bestaudio",
      "--output",
      // yt-dlp treats --output as a template; titles containing e.g.
      // "%(id)s" would otherwise be expanded and the file never found.
      outputPath.replace(/%/g, "%%"),
    ];
    appendYtDlpCookieArgs(ytdlpArgs, {
      cookiesFile: config.get("cookiesFile"),
      cookiesFromBrowser: config.get("cookiesFromBrowser"),
    });
    ytdlpArgs.push(watchUrl);

    await this.runProcess("yt-dlp", ytdlpArgs, signal);
    if (!existsSync(outputPath)) {
      throw new Error(
        "yt-dlp exited successfully but no output file was found",
      );
    }
  }

  private async downloadCoverArt(
    videoId: string,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const candidates = [
      `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    ];
    for (const url of candidates) {
      this.throwIfAborted(signal);
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) continue;
        const image = Buffer.from(await response.arrayBuffer());
        if (image.length === 0) continue;
        writeFileSync(outputPath, image);
        return true;
      } catch (error) {
        if (isDownloadCancelledError(error) || signal.aborted) {
          throw new DownloadCancelledError();
        }
        continue;
      }
    }

    return false;
  }

  private async recordViaMpv(
    videoId: string,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<void> {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    await this.runProcess(
      "mpv",
      [
        watchUrl,
        "--no-video",
        "--ao=null",
        "--ytdl=yes",
        "--really-quiet",
        `--stream-record=${outputPath}`,
      ],
      signal,
    );
    if (!existsSync(outputPath)) {
      throw new Error("mpv exited successfully but no output file was found");
    }
  }

  private async runRecordingSession(
    url: string,
    outputPath: string,
    format: DownloadFormat,
    signal: AbortSignal,
  ): Promise<RecordingResult> {
    const tempSource = `${outputPath}.source`;
    unlinkIfExists(tempSource);

    try {
      try {
        await this.recordStreamViaYtDlp(url, tempSource, signal);
      } catch (ytdlpError) {
        if (isDownloadCancelledError(ytdlpError) || signal.aborted) {
          return this.finalizeRecordingAfterCapture(
            tempSource,
            outputPath,
            format,
            url,
          );
        }
        logger.warn("DownloadService", "yt-dlp recording failed, trying mpv", {
          url,
          error:
            ytdlpError instanceof Error
              ? ytdlpError.message
              : String(ytdlpError),
        });
        unlinkIfExists(tempSource);
        await this.recordStreamViaMpv(url, tempSource, signal);
      }

      return this.finalizeRecordingAfterCapture(
        tempSource,
        outputPath,
        format,
        url,
      );
    } catch (error) {
      if (isDownloadCancelledError(error) || signal.aborted) {
        return this.finalizeRecordingAfterCapture(
          tempSource,
          outputPath,
          format,
          url,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      logger.error("DownloadService", "Recording failed", {
        url,
        error: message,
      });
      unlinkIfExists(tempSource);
      return {
        outputPath: null,
        stoppedBy: "error",
        error: message,
      };
    }
  }

  private async recordStreamViaYtDlp(
    url: string,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<void> {
    const config = getConfigService();
    const ytdlpArgs = [
      "--no-playlist",
      "--quiet",
      "--no-warnings",
      "--no-part",
      "--js-runtimes",
      "node",
      "-f",
      "bestaudio",
      "--output",
      outputPath.replace(/%/g, "%%"),
    ];
    if (/\.m3u8(\?|$)/i.test(url) || /youtube\.com|youtu\.be/i.test(url)) {
      ytdlpArgs.splice(4, 0, "--hls-use-mpegts");
    }
    appendYtDlpCookieArgs(ytdlpArgs, {
      cookiesFile: config.get("cookiesFile"),
      cookiesFromBrowser: config.get("cookiesFromBrowser"),
    });
    ytdlpArgs.push(url);
    await this.runRecordingProcess("yt-dlp", ytdlpArgs, signal);
  }

  private async recordStreamViaMpv(
    url: string,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<void> {
    await this.runRecordingProcess(
      "mpv",
      [
        url,
        "--no-video",
        "--ao=null",
        "--ytdl=yes",
        "--really-quiet",
        `--stream-record=${outputPath}`,
      ],
      signal,
    );
  }

  private async runRecordingProcess(
    command: string,
    args: string[],
    signal?: AbortSignal,
  ): Promise<{ stdout: string; stderr: string }> {
    if (signal?.aborted) {
      throw new DownloadCancelledError();
    }

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DownloadCancelledError());
        return;
      }

      const child = spawn(command, args, { windowsHide: true });
      this.recordingChild = child;
      let stderr = "";
      let stdout = "";

      const onAbort = (): void => {
        killChildProcess(child);
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      child.stderr?.on("data", chunk => {
        stderr += String(chunk);
      });
      child.stdout?.on("data", chunk => {
        stdout += String(chunk);
      });
      child.on("error", error => {
        signal?.removeEventListener("abort", onAbort);
        if (this.recordingChild === child) {
          this.recordingChild = null;
        }
        reject(error);
      });
      child.on("exit", code => {
        signal?.removeEventListener("abort", onAbort);
        if (this.recordingChild === child) {
          this.recordingChild = null;
        }

        if (signal?.aborted) {
          reject(new DownloadCancelledError());
          return;
        }

        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }

        reject(
          new Error(
            (stderr || stdout).trim() || `${command} exited with code ${code}`,
          ),
        );
      });
    });
  }

  private async finalizeRecordingAfterCapture(
    tempSource: string,
    outputPath: string,
    format: DownloadFormat,
    url: string,
  ): Promise<RecordingResult> {
    const stoppedBy = this.recordingStopReason;
    const captured = this.resolveCapturedSourcePath(tempSource);
    if (!captured) {
      unlinkIfExists(tempSource);
      unlinkIfExists(`${tempSource}.part`);
      return {
        outputPath: null,
        stoppedBy: stoppedBy === "user" ? "error" : stoppedBy,
        error: "Recording produced no audio.",
      };
    }

    try {
      await this.convertRecordingFile(captured, outputPath, format);
      unlinkIfExists(tempSource);
    } catch (error) {
      logger.warn(
        "DownloadService",
        "Recording convert failed, keeping captured source",
        {
          error: error instanceof Error ? error.message : String(error),
        },
      );
      try {
        renameSync(captured, outputPath);
      } catch {
        copyFileSync(captured, outputPath);
        unlinkIfExists(captured);
      }
    }
    unlinkIfExists(tempSource);
    unlinkIfExists(`${tempSource}.part`);

    const videoId = extractYoutubeVideoId(url);
    if (videoId && existsSync(outputPath)) {
      upsertDownloadsIndexEntry(videoId, outputPath, format);
    }

    logger.info("DownloadService", "Recording saved", {
      outputPath,
      stoppedBy,
    });
    return { outputPath, stoppedBy };
  }

  private async convertRecordingFile(
    sourcePath: string,
    destinationPath: string,
    format: DownloadFormat,
  ): Promise<void> {
    await this.ensureFfmpeg();
    const title = this.recordingTitle ?? "Recording";
    const args = buildFfmpegConvertArgs({
      format,
      sourcePath,
      destinationPath,
      metadataArgs: [
        "-metadata",
        `title=${title}`,
        "-metadata",
        "artist=Live Recording",
        "-metadata",
        "album=Recordings",
      ],
    });
    await this.runRecordingProcess("ffmpeg", args);
  }

  private resolveCapturedSourcePath(tempSource: string): string | null {
    const candidates = [tempSource, `${tempSource}.part`];
    for (const candidate of candidates) {
      if (this.recordingFileHasBytes(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private recordingFileHasBytes(filePath: string): boolean {
    if (!existsSync(filePath)) {
      return false;
    }
    try {
      return statSync(filePath).size > 0;
    } catch {
      return false;
    }
  }

  private finalizeRecordingFileBestEffort(): void {
    const outputPath = this.recordingOutputPath;
    if (!outputPath) {
      return;
    }
    const tempSource = `${outputPath}.source`;
    const captured = this.resolveCapturedSourcePath(tempSource);
    if (existsSync(outputPath) || !captured) {
      return;
    }
    try {
      renameSync(captured, outputPath);
    } catch {
      // Best-effort on process exit
    }
  }

  private clearRecordingCapTimer(): void {
    if (this.recordingCapTimer) {
      clearTimeout(this.recordingCapTimer);
      this.recordingCapTimer = null;
    }
  }

  private resetRecordingState(): void {
    this.clearRecordingCapTimer();
    this.recordingController = null;
    this.recordingChild = null;
    this.recordingPromise = null;
    this.recordingStartedAt = null;
    this.recordingTitle = null;
    this.recordingSourceId = null;
    this.recordingUrl = null;
    this.recordingOutputPath = null;
    this.recordingMaxMinutes = 0;
    this.recordingStopReason = "user";
  }
}

let downloadServiceInstance: DownloadService | null = null;

export function getDownloadService(): DownloadService {
  if (!downloadServiceInstance) {
    downloadServiceInstance = new DownloadService();
  }
  return downloadServiceInstance;
}

export function resetDownloadServiceForTests(): void {
  if (downloadServiceInstance?.isDownloading()) {
    downloadServiceInstance.cancel();
  }
  if (downloadServiceInstance?.isRecording()) {
    downloadServiceInstance.stopRecordingSync("exit");
  }
  downloadServiceInstance = null;
}
