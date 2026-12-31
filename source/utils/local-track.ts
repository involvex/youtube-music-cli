import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { DownloadFormat } from "../types/config.types.ts";
import { normalizeDownloadFormat } from "../types/config.types.ts";
import type { Track } from "../types/youtube-music.types.ts";
import { CONFIG_DIR } from "./constants.ts";
import {
  getDownloadFormatExtension,
  orderedDownloadFormats,
} from "./download-path.ts";

export const DOWNLOADS_INDEX_FILE = path.join(
  CONFIG_DIR,
  "downloads-index.json",
);

export type DownloadsIndexEntry = {
  path: string;
  format: DownloadFormat;
  updatedAt: string;
};

export type DownloadsIndex = {
  schemaVersion: 1;
  tracks: Record<string, DownloadsIndexEntry>;
};

export type TrackPlaySource = "local" | "youtube";

export type ResolvedTrackPlay = {
  url: string;
  source: TrackPlaySource;
};

/** Classify media for PlayerService.play — absolute/file paths pass through. */
export function classifyPlayMedia(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  if (url.startsWith("file:")) {
    return url;
  }
  if (path.isAbsolute(url)) {
    return url;
  }
  return `https://www.youtube.com/watch?v=${url}`;
}

export function sanitizeDownloadFilename(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim();
  // Artist/album names come from remote metadata; "." or ".." used as a
  // path segment would escape the download directory.
  return /^\.+$/.test(cleaned) ? cleaned.replace(/\./g, "_") : cleaned;
}

/** YouTube watch / youtu.be / music.youtube.com video id, otherwise null. */
export function extractYoutubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[\w-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      return id && /^[\w-]{11}$/.test(id) ? id : null;
    }
    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com"
    ) {
      const watchId = parsed.searchParams.get("v");
      if (watchId && /^[\w-]{11}$/.test(watchId)) {
        return watchId;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function getRecordingDestinationPath(
  title: string,
  id: string,
  directory: string,
  format: DownloadFormat,
  timestamp: string,
): string {
  const recordingsDir = path.join(directory, "Recordings");
  const titlePart = sanitizeDownloadFilename(title) || "recording";
  const idPart = sanitizeDownloadFilename(id) || "stream";
  const stamp = sanitizeDownloadFilename(timestamp) || timestamp;
  const extension = getDownloadFormatExtension(format);
  return path.join(
    recordingsDir,
    `${titlePart} [${idPart}] ${stamp}.${extension}`,
  );
}

export function getTrackDestinationPath(
  track: Track,
  directory: string,
  format: DownloadFormat,
): string {
  const artist = track.artists[0]?.name ?? "Unknown Artist";
  const album = track.album?.name ?? "Singles";
  const artistDir = sanitizeDownloadFilename(artist) || "Unknown Artist";
  const albumDir = sanitizeDownloadFilename(album) || "Singles";
  const titlePart = sanitizeDownloadFilename(track.title) || "track";
  const idPart = sanitizeDownloadFilename(track.videoId) || track.videoId;
  const fileName = `${titlePart} [${idPart}]`;
  const extension = getDownloadFormatExtension(format);
  return path.join(directory, artistDir, albumDir, `${fileName}.${extension}`);
}

/** Pre-videoId layout: `{Title}.{ext}` (no id in filename). */
export function getLegacyTrackDestinationPath(
  track: Track,
  directory: string,
  format: DownloadFormat,
): string {
  const artist = track.artists[0]?.name ?? "Unknown Artist";
  const album = track.album?.name ?? "Singles";
  const artistDir = sanitizeDownloadFilename(artist) || "Unknown Artist";
  const albumDir = sanitizeDownloadFilename(album) || "Singles";
  const fileName = sanitizeDownloadFilename(track.title) || track.videoId;
  const extension = getDownloadFormatExtension(format);
  return path.join(directory, artistDir, albumDir, `${fileName}.${extension}`);
}

function firstExistingPath(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolve a local file for a track: index hit first, then path reconstruct
 * (videoId filename, then legacy title-only).
 */
export function resolveLocalTrackPath(
  track: Track,
  options: {
    downloadDirectory?: string;
    downloadFormat?: DownloadFormat;
    indexPath?: string;
  } = {},
): string | null {
  const indexPath = options.indexPath ?? DOWNLOADS_INDEX_FILE;
  const index = loadDownloadsIndex(indexPath);
  const entry = index.tracks[track.videoId];
  if (entry?.path && existsSync(entry.path)) {
    return entry.path;
  }

  const directory = options.downloadDirectory?.trim();
  if (!directory) {
    return null;
  }

  // Configured format first, then every other format (mp3/m4a/flac/ogg) —
  // a track downloaded before a format switch stays playable offline.
  const formats = orderedDownloadFormats(
    normalizeDownloadFormat(options.downloadFormat),
  );
  const candidates = [
    ...formats.map(format => getTrackDestinationPath(track, directory, format)),
    ...formats.map(format =>
      getLegacyTrackDestinationPath(track, directory, format),
    ),
  ];
  return firstExistingPath(candidates);
}

export function loadDownloadsIndex(
  indexPath: string = DOWNLOADS_INDEX_FILE,
): DownloadsIndex {
  try {
    if (!existsSync(indexPath)) {
      return { schemaVersion: 1, tracks: {} };
    }
    const raw = JSON.parse(
      readFileSync(indexPath, "utf8"),
    ) as Partial<DownloadsIndex>;
    if (
      raw.schemaVersion !== 1 ||
      typeof raw.tracks !== "object" ||
      !raw.tracks
    ) {
      return { schemaVersion: 1, tracks: {} };
    }
    return { schemaVersion: 1, tracks: raw.tracks };
  } catch {
    return { schemaVersion: 1, tracks: {} };
  }
}

export function saveDownloadsIndex(
  index: DownloadsIndex,
  indexPath: string = DOWNLOADS_INDEX_FILE,
): void {
  const dir = path.dirname(indexPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(indexPath, JSON.stringify(index, null, 2), "utf8");
}

export function upsertDownloadsIndexEntry(
  videoId: string,
  filePath: string,
  format: DownloadFormat,
  indexPath: string = DOWNLOADS_INDEX_FILE,
): void {
  const index = loadDownloadsIndex(indexPath);
  index.tracks[videoId] = {
    path: path.resolve(filePath),
    format,
    updatedAt: new Date().toISOString(),
  };
  saveDownloadsIndex(index, indexPath);
}

/**
 * Check if a track is immediately playable offline (exists locally and no network required).
 * Returns true if the track has a local file available.
 */
export function isTrackPlayableOffline(
  track: Track,
  options: {
    preferLocal?: boolean;
    downloadDirectory?: string;
    downloadFormat?: DownloadFormat;
    indexPath?: string;
  } = {},
): boolean {
  const preferLocal = options.preferLocal ?? true;
  if (!preferLocal) {
    return false;
  }

  const localPath = resolveLocalTrackPath(track, options);
  return localPath !== null;
}

/**
 * Check if all tracks in a list are playable offline.
 */
export function areTracksPlayableOffline(
  tracks: Track[],
  options: {
    preferLocal?: boolean;
    downloadDirectory?: string;
    downloadFormat?: DownloadFormat;
    indexPath?: string;
  } = {},
): boolean {
  return tracks.every(track => isTrackPlayableOffline(track, options));
}

export function resolveTrackPlayUrl(
  track: Track,
  options: {
    preferLocal?: boolean;
    downloadDirectory?: string;
    downloadFormat?: DownloadFormat;
    indexPath?: string;
  } = {},
): ResolvedTrackPlay {
  const preferLocal = options.preferLocal ?? true;
  if (preferLocal) {
    const localPath = resolveLocalTrackPath(track, options);
    if (localPath) {
      return { url: localPath, source: "local" };
    }
  }
  return {
    url: `https://www.youtube.com/watch?v=${track.videoId}`,
    source: "youtube",
  };
}

/**
 * Reset the downloads index for testing purposes.
 * This is only meant for unit tests.
 */
export function resetDownloadsIndexForTests(): void {
  try {
    const indexPath = DOWNLOADS_INDEX_FILE;
    const index: DownloadsIndex = { schemaVersion: 1, tracks: {} };
    const dir = path.dirname(indexPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(indexPath, JSON.stringify(index, null, 2), "utf8");
  } catch {
    // Ignore errors in test environment
  }
}
