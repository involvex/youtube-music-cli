import type { HistoryEntry } from "../types/history.types.ts";
import type { Playlist } from "../types/youtube-music.types.ts";
import { formatTime } from "./format.ts";

export type PlaylistArtistStat = {
  name: string;
  trackCount: number;
};

export type PlaylistStats = {
  trackCount: number;
  totalDurationMs: number;
  tracksWithDuration: number;
  historyPlays: number;
  topArtists: PlaylistArtistStat[];
};

export function computePlaylistStats(
  playlist: Playlist,
  history: readonly HistoryEntry[],
): PlaylistStats {
  const tracks = playlist.tracks;
  const artistCounts = new Map<string, number>();
  let totalDurationMs = 0;
  let tracksWithDuration = 0;
  const playlistIds = new Set(tracks.map(track => track.videoId));

  for (const track of tracks) {
    if (typeof track.duration === "number" && track.duration > 0) {
      totalDurationMs += track.duration;
      tracksWithDuration += 1;
    }

    for (const artist of track.artists ?? []) {
      const name = artist.name?.trim();
      if (!name) {
        continue;
      }
      artistCounts.set(name, (artistCounts.get(name) ?? 0) + 1);
    }
  }

  let historyPlays = 0;
  for (const entry of history) {
    if (playlistIds.has(entry.track.videoId)) {
      historyPlays += 1;
    }
  }

  const topArtists = [...artistCounts.entries()]
    .map(([name, trackCount]) => ({ name, trackCount }))
    .toSorted(
      (a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name),
    )
    .slice(0, 3);

  return {
    trackCount: tracks.length,
    totalDurationMs,
    tracksWithDuration,
    historyPlays,
    topArtists,
  };
}

export function formatPlaylistStatsSummary(stats: PlaylistStats): string {
  const parts: string[] = [`${stats.trackCount} tracks`];

  if (stats.tracksWithDuration > 0) {
    parts.push(formatTime(stats.totalDurationMs));
  }

  if (stats.historyPlays > 0) {
    parts.push(`${stats.historyPlays} plays in history`);
  }

  if (stats.topArtists.length > 0) {
    const artists = stats.topArtists
      .map(artist => `${artist.name} (${artist.trackCount})`)
      .join(", ");
    parts.push(`top: ${artists}`);
  }

  return parts.join(" · ");
}
