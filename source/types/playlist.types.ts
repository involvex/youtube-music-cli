// Playlist type definitions
import type { Track } from "./youtube-music.types.ts";

export interface Playlist {
  playlistId: string;
  name: string;
  tracks: Track[];
  /** Video IDs from the last successful pull/push (membership baseline). */
  syncBaseline?: string[];
  /** ISO timestamp of the last successful pull/push. */
  syncedAt?: string;
}

export interface PlaylistEntry {
  playlistId: string;
}

export interface PlaylistWithEntries extends Playlist {
  entries: PlaylistEntry[];
}
