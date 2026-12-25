import type { Playlist, Track } from "../types/youtube-music.types.ts";
import { parsePlayTargetLine } from "./parse-play-targets.ts";

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record["videoId"] === "string" && record["videoId"].length > 0;
}

function normalizeTrack(track: Track): Track {
  return {
    videoId: track.videoId,
    title: track.title || track.videoId,
    artists: Array.isArray(track.artists) ? track.artists : [],
    album: track.album,
    duration: track.duration,
  };
}

export function parseQueueJson(raw: string): Track[] {
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    return parsed.filter(isTrack).map(normalizeTrack);
  }
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const tracks = record["tracks"] ?? record["queue"];
    if (Array.isArray(tracks)) {
      return tracks.filter(isTrack).map(normalizeTrack);
    }
  }
  return [];
}

export function parseQueueM3u8(raw: string): Track[] {
  const tracks: Track[] = [];
  const seen = new Set<string>();
  let pendingTitle = "";

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.startsWith("#EXTINF:")) {
      const comma = trimmed.indexOf(",");
      pendingTitle = comma >= 0 ? trimmed.slice(comma + 1).trim() : "";
      continue;
    }
    if (trimmed.startsWith("#")) {
      continue;
    }

    const videoId = parsePlayTargetLine(trimmed);
    if (!videoId || seen.has(videoId)) {
      pendingTitle = "";
      continue;
    }
    seen.add(videoId);
    tracks.push({
      videoId,
      title: pendingTitle || videoId,
      artists: [],
    });
    pendingTitle = "";
  }

  return tracks;
}

export function parseQueueFile(path: string, raw: string): Track[] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".m3u8") || lower.endsWith(".m3u")) {
    return parseQueueM3u8(raw);
  }
  if (lower.endsWith(".json")) {
    return parseQueueJson(raw);
  }

  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseQueueJson(raw);
  }
  return parseQueueM3u8(raw);
}

export function tracksToQueuePlaylist(
  tracks: Track[],
  name = "ymc-queue",
): Playlist {
  return {
    playlistId: "queue-import",
    name,
    tracks,
  };
}
