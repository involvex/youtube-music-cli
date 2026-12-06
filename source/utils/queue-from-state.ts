import type { PersistedPlayerState } from "../services/player-state/player-state.service.ts";
import type { Playlist, Track } from "../types/youtube-music.types.ts";

export function collectQueueTracksFromState(
  state: PersistedPlayerState,
): Track[] {
  const { queue, queuePosition, currentTrack } = state;
  if (queue.length > 0) {
    const start = Math.max(0, Math.min(queuePosition, queue.length - 1));
    return queue.slice(start);
  }
  return currentTrack ? [currentTrack] : [];
}

export function buildQueuePlaylistFromState(
  state: PersistedPlayerState,
  name = "ymc-queue",
): Playlist | null {
  const tracks = collectQueueTracksFromState(state);
  if (tracks.length === 0) {
    return null;
  }

  return {
    playlistId: "queue-export",
    name,
    tracks,
  };
}
