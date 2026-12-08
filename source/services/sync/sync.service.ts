// YouTube Music playlist sync service
import type {
  Playlist,
  SearchResponse,
  Track,
} from "../../types/youtube-music.types.ts";
import { getAuthService } from "../auth/auth.service.ts";
import { getConfigService } from "../config/config.service.ts";
import { logger } from "../logger/logger.service.ts";
import { getMusicService } from "../youtube-music/api.ts";

export interface PlaylistTrackDiff {
  added: number;
  removed: number;
  unchanged: number;
}

export interface PlaylistMembershipDiff {
  localAdds: string[];
  localRemoves: string[];
  remoteAdds: string[];
  remoteRemoves: string[];
}

export type SyncConflictStrategy = "abort" | "remote" | "local";

export interface SyncResult {
  playlistId: string;
  playlistName: string;
  trackCount: number;
  wasUpdated: boolean;
  added: number;
  removed: number;
  unchanged: number;
}

export interface SyncPushResult {
  playlistId: string;
  playlistName: string;
  status: "pushed" | "noop" | "pulled" | "conflict";
  added: number;
  removed: number;
  conflict?: PlaylistMembershipDiff;
  trackCount: number;
}

export interface SyncProgress {
  status: "fetching" | "saving" | "pushing" | "completed" | "failed";
  current: number;
  total: number;
  message: string;
}

export type SyncProgressCallback = (progress: SyncProgress) => void;

function normalizeYtmPlaylistId(input: string): string {
  const trimmed = input.trim();

  // Extract from YouTube Music / YouTube URL if present
  // https://music.youtube.com/playlist?list=VLXXXXXXXXXXXXX
  // https://www.youtube.com/watch?v=...&list=...
  const urlMatch = trimmed.match(/[?&]list=([^&\s]+)/);
  if (urlMatch) {
    return urlMatch[1]!;
  }

  // Already a valid playlist ID (may have VL prefix)
  if (/^(VL)?[A-Za-z0-9_-]+$/.test(trimmed) && trimmed.length >= 10) {
    return trimmed;
  }

  return trimmed;
}

export function trackVideoIds(tracks: Track[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const track of tracks) {
    const id = track.videoId?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function diffPlaylistTracks(
  previous: Track[],
  incoming: Track[],
): PlaylistTrackDiff {
  const prevIds = new Set(trackVideoIds(previous));
  const nextIds = new Set(trackVideoIds(incoming));

  let added = 0;
  let unchanged = 0;
  for (const id of nextIds) {
    if (prevIds.has(id)) {
      unchanged++;
    } else {
      added++;
    }
  }

  let removed = 0;
  for (const id of prevIds) {
    if (!nextIds.has(id)) {
      removed++;
    }
  }

  return { added, removed, unchanged };
}

/**
 * Three-way membership diff against the last pull/push baseline.
 * Order is ignored; duplicate video ids collapse to a set.
 */
export function diffPlaylistMembership(
  baselineIds: string[],
  localIds: string[],
  remoteIds: string[],
): PlaylistMembershipDiff {
  const baseline = new Set(baselineIds.filter(Boolean));
  const local = new Set(localIds.filter(Boolean));
  const remote = new Set(remoteIds.filter(Boolean));

  const localAdds: string[] = [];
  const localRemoves: string[] = [];
  const remoteAdds: string[] = [];
  const remoteRemoves: string[] = [];

  for (const id of local) {
    if (!baseline.has(id)) localAdds.push(id);
  }
  for (const id of baseline) {
    if (!local.has(id)) localRemoves.push(id);
  }
  for (const id of remote) {
    if (!baseline.has(id)) remoteAdds.push(id);
  }
  for (const id of baseline) {
    if (!remote.has(id)) remoteRemoves.push(id);
  }

  localAdds.sort();
  localRemoves.sort();
  remoteAdds.sort();
  remoteRemoves.sort();

  return { localAdds, localRemoves, remoteAdds, remoteRemoves };
}

export function hasMembershipConflict(diff: PlaylistMembershipDiff): boolean {
  const localChanged =
    diff.localAdds.length > 0 || diff.localRemoves.length > 0;
  const remoteChanged =
    diff.remoteAdds.length > 0 || diff.remoteRemoves.length > 0;
  return localChanged && remoteChanged;
}

export function hasLocalMembershipChanges(
  diff: PlaylistMembershipDiff,
): boolean {
  return diff.localAdds.length > 0 || diff.localRemoves.length > 0;
}

export function playlistIdsMatch(a: string, b: string): boolean {
  const left = a.trim();
  const right = b.trim();
  if (!left || !right) return false;
  const leftNorm = left.replace(/^VL/, "");
  const rightNorm = right.replace(/^VL/, "");
  return (
    left === right ||
    left === rightNorm ||
    left === `VL${rightNorm}` ||
    leftNorm === rightNorm
  );
}

export function findPlaylistById(
  playlists: readonly Playlist[],
  playlistId: string,
): Playlist | undefined {
  return playlists.find(p => playlistIdsMatch(p.playlistId, playlistId));
}

export function findPlaylistsByName(
  playlists: readonly Playlist[],
  name: string,
): Playlist[] {
  const needle = name.trim().toLowerCase();
  if (!needle) return [];
  return playlists.filter(p => p.name.trim().toLowerCase() === needle);
}

/**
 * Resolve a sync CLI argument: a 1–4 digit list index maps to a saved
 * playlist id when in range; otherwise treat the value as a YTM id/URL.
 */
export function resolveSyncPlaylistArg(
  arg: string,
  playlists: readonly Playlist[],
): { playlistId: string; fromIndex: boolean } {
  const trimmed = arg.trim();
  if (/^\d{1,4}$/.test(trimmed)) {
    const index = Number.parseInt(trimmed, 10) - 1;
    if (index >= 0 && index < playlists.length) {
      return {
        playlistId: playlists[index]!.playlistId,
        fromIndex: true,
      };
    }
  }

  return {
    playlistId: normalizeYtmPlaylistId(trimmed),
    fromIndex: false,
  };
}

class SyncService {
  private getConfig() {
    return getConfigService();
  }

  private getAuthStatus() {
    return getAuthService().getStatus();
  }

  /**
   * Check if the user is authenticated (cookie or OAuth2)
   */
  isAuthenticated(): boolean {
    return this.getAuthStatus().loggedIn;
  }

  /**
   * Sync a YouTube Music playlist by ID or URL to local config.
   * This fetches the playlist using the authenticated API and saves it locally.
   */
  async syncPlaylist(
    urlOrId: string,
    customName?: string,
    onProgress?: SyncProgressCallback,
  ): Promise<SyncResult> {
    const playlistId = normalizeYtmPlaylistId(urlOrId);

    if (!playlistId) {
      throw new Error("Invalid YouTube Music playlist ID or URL");
    }

    onProgress?.({
      status: "fetching",
      current: 0,
      total: 0,
      message: `Fetching playlist ${playlistId} from YouTube Music...`,
    });

    const musicService = getMusicService();
    const playlist = await musicService.getPlaylist(playlistId);

    if (!playlist || playlist.tracks.length === 0) {
      throw new Error(
        `Could not find playlist or it has no tracks: ${playlistId}`,
      );
    }

    onProgress?.({
      status: "saving",
      current: 0,
      total: playlist.tracks.length,
      message: `Saving ${playlist.tracks.length} tracks to local config...`,
    });

    const playlistName = customName ?? playlist.name;
    const result = this.savePlaylist(playlistId, playlistName, playlist.tracks);

    onProgress?.({
      status: "completed",
      current: playlist.tracks.length,
      total: playlist.tracks.length,
      message: `Successfully synced "${playlistName}" (${playlist.tracks.length} tracks; +${result.added}/-${result.removed}/=${result.unchanged})`,
    });

    logger.info("SyncService", "Playlist synced", {
      playlistId,
      playlistName,
      trackCount: playlist.tracks.length,
      wasUpdated: result.wasUpdated,
      added: result.added,
      removed: result.removed,
      unchanged: result.unchanged,
    });

    return result;
  }

  /**
   * Push local membership changes for a previously pulled playlist back to YTM.
   */
  async pushPlaylist(
    urlOrId: string,
    options: {
      onConflict?: SyncConflictStrategy;
      onProgress?: SyncProgressCallback;
    } = {},
  ): Promise<SyncPushResult> {
    const onConflict = options.onConflict ?? "abort";
    const onProgress = options.onProgress;
    const playlistId = normalizeYtmPlaylistId(urlOrId);

    if (!playlistId) {
      throw new Error("Invalid YouTube Music playlist ID or URL");
    }

    const local = this.findLocalPlaylist(playlistId);
    if (!local) {
      throw new Error(
        `No local playlist found for ${playlistId}. Pull first with: ymc sync ${playlistId}`,
      );
    }

    if (!local.syncBaseline) {
      throw new Error(
        `Playlist "${local.name}" has no sync baseline. Pull once before pushing:\n  ymc sync ${playlistId}`,
      );
    }

    // Refuse TUI-only local playlists (timestamp ids from createPlaylist).
    if (/^\d{10,16}$/.test(local.playlistId)) {
      throw new Error(
        `Playlist "${local.name}" was created locally and cannot be pushed. Sync a YouTube Music playlist first.`,
      );
    }

    onProgress?.({
      status: "fetching",
      current: 0,
      total: 0,
      message: `Fetching remote playlist ${playlistId}...`,
    });

    const musicService = getMusicService();
    const remote = await musicService.getPlaylist(playlistId);
    if (!remote || remote.tracks.length === 0) {
      throw new Error(
        `Could not find playlist or it has no tracks: ${playlistId}`,
      );
    }

    const baselineIds = [...local.syncBaseline];
    const localIds = trackVideoIds(local.tracks);
    const remoteIds = trackVideoIds(remote.tracks);
    const membership = diffPlaylistMembership(baselineIds, localIds, remoteIds);

    if (!hasLocalMembershipChanges(membership)) {
      // Remote-only drift: refresh local to match server baseline.
      if (
        membership.remoteAdds.length > 0 ||
        membership.remoteRemoves.length > 0
      ) {
        onProgress?.({
          status: "saving",
          current: 0,
          total: remote.tracks.length,
          message: "No local changes; refreshing local copy from remote...",
        });
        const saved = this.savePlaylist(playlistId, local.name, remote.tracks);
        onProgress?.({
          status: "completed",
          current: remote.tracks.length,
          total: remote.tracks.length,
          message: `Remote changed; local refreshed (${remote.tracks.length} tracks)`,
        });
        return {
          playlistId,
          playlistName: local.name,
          status: "pulled",
          added: saved.added,
          removed: saved.removed,
          trackCount: remote.tracks.length,
        };
      }

      onProgress?.({
        status: "completed",
        current: 0,
        total: 0,
        message: "Nothing to push; local and remote match the baseline.",
      });
      return {
        playlistId,
        playlistName: local.name,
        status: "noop",
        added: 0,
        removed: 0,
        trackCount: local.tracks.length,
      };
    }

    if (hasMembershipConflict(membership)) {
      if (onConflict === "abort") {
        return {
          playlistId,
          playlistName: local.name,
          status: "conflict",
          added: 0,
          removed: 0,
          conflict: membership,
          trackCount: local.tracks.length,
        };
      }

      if (onConflict === "remote") {
        onProgress?.({
          status: "saving",
          current: 0,
          total: remote.tracks.length,
          message:
            "Conflict: taking remote playlist (discarding local membership edits)...",
        });
        const saved = this.savePlaylist(playlistId, local.name, remote.tracks);
        onProgress?.({
          status: "completed",
          current: remote.tracks.length,
          total: remote.tracks.length,
          message: `Conflict resolved with remote (${remote.tracks.length} tracks)`,
        });
        return {
          playlistId,
          playlistName: local.name,
          status: "pulled",
          added: saved.added,
          removed: saved.removed,
          conflict: membership,
          trackCount: remote.tracks.length,
        };
      }

      // onConflict === "local": apply local delta onto current remote
      onProgress?.({
        status: "pushing",
        current: 0,
        total: membership.localAdds.length + membership.localRemoves.length,
        message: `Conflict: applying local +${membership.localAdds.length}/-${membership.localRemoves.length} onto remote...`,
      });

      await musicService.editPlaylistMembership(
        playlistId,
        membership.localAdds,
        membership.localRemoves,
      );

      const refreshed = await musicService.getPlaylist(playlistId);
      const saved = this.savePlaylist(playlistId, local.name, refreshed.tracks);

      onProgress?.({
        status: "completed",
        current: refreshed.tracks.length,
        total: refreshed.tracks.length,
        message: `Pushed local edits through conflict (+${membership.localAdds.length}/-${membership.localRemoves.length})`,
      });

      return {
        playlistId,
        playlistName: local.name,
        status: "pushed",
        added: membership.localAdds.length,
        removed: membership.localRemoves.length,
        conflict: membership,
        trackCount: saved.trackCount,
      };
    }

    // Only local changed — push the delta
    onProgress?.({
      status: "pushing",
      current: 0,
      total: membership.localAdds.length + membership.localRemoves.length,
      message: `Pushing +${membership.localAdds.length}/-${membership.localRemoves.length} to YouTube Music...`,
    });

    await musicService.editPlaylistMembership(
      playlistId,
      membership.localAdds,
      membership.localRemoves,
    );

    const refreshed = await musicService.getPlaylist(playlistId);
    const saved = this.savePlaylist(playlistId, local.name, refreshed.tracks);

    onProgress?.({
      status: "completed",
      current: refreshed.tracks.length,
      total: refreshed.tracks.length,
      message: `Pushed "${local.name}" (+${membership.localAdds.length}/-${membership.localRemoves.length})`,
    });

    logger.info("SyncService", "Playlist pushed", {
      playlistId,
      playlistName: local.name,
      added: membership.localAdds.length,
      removed: membership.localRemoves.length,
      trackCount: saved.trackCount,
    });

    return {
      playlistId,
      playlistName: local.name,
      status: "pushed",
      added: membership.localAdds.length,
      removed: membership.localRemoves.length,
      trackCount: saved.trackCount,
    };
  }

  /**
   * Search for YouTube Music playlists.
   */
  async searchPlaylists(query: string, limit = 10): Promise<Playlist[]> {
    const musicService = getMusicService();
    const response: SearchResponse = await musicService.search(query, {
      type: "playlists",
      limit,
    });

    return response.results
      .filter(r => r.type === "playlist")
      .map(r => r.data as Playlist);
  }

  /**
   * List all locally synced/saved playlists.
   */
  listPlaylists(): Playlist[] {
    return this.getConfig().get("playlists") ?? [];
  }

  private findLocalPlaylist(playlistId: string): Playlist | undefined {
    return findPlaylistById(this.listPlaylists(), playlistId);
  }

  /**
   * Save or update a playlist in local config.
   * If a playlist with the same ID exists, update it.
   * Otherwise create a new entry.
   * Always refreshes syncBaseline / syncedAt from the saved remote tracks.
   */
  private savePlaylist(
    playlistId: string,
    name: string,
    tracks: Track[],
  ): SyncResult {
    const config = this.getConfig();
    const existingPlaylists = config.get("playlists") ?? [];

    const existingIndex = existingPlaylists.findIndex(p =>
      playlistIdsMatch(p.playlistId, playlistId),
    );

    let wasUpdated = false;
    let diff: PlaylistTrackDiff;
    const syncedAt = new Date().toISOString();
    const syncBaseline = trackVideoIds(tracks);
    const entry: Playlist = {
      playlistId,
      name,
      tracks,
      syncBaseline,
      syncedAt,
    };

    if (existingIndex >= 0) {
      const previousTracks = existingPlaylists[existingIndex]?.tracks ?? [];
      diff = diffPlaylistTracks(previousTracks, tracks);
      // Keep the stored playlistId shape if it already matched a VL/non-VL variant
      entry.playlistId =
        existingPlaylists[existingIndex]?.playlistId ?? playlistId;
      existingPlaylists[existingIndex] = entry;
      wasUpdated = true;
      logger.info("SyncService", "Playlist updated", {
        playlistId: entry.playlistId,
        name,
        ...diff,
        baselineSize: syncBaseline.length,
      });
    } else {
      diff = {
        added: syncBaseline.length,
        removed: 0,
        unchanged: 0,
      };
      existingPlaylists.push(entry);
      logger.info("SyncService", "Playlist added", {
        playlistId,
        name,
        ...diff,
        baselineSize: syncBaseline.length,
      });
    }

    config.set("playlists", existingPlaylists);

    return {
      playlistId: entry.playlistId,
      playlistName: name,
      trackCount: tracks.length,
      wasUpdated,
      added: diff.added,
      removed: diff.removed,
      unchanged: diff.unchanged,
    };
  }

  /**
   * Delete a synced playlist from local config.
   */
  deletePlaylist(playlistId: string): boolean {
    const config = this.getConfig();
    const existingPlaylists = config.get("playlists") ?? [];
    const index = existingPlaylists.findIndex(p => p.playlistId === playlistId);

    if (index >= 0) {
      existingPlaylists.splice(index, 1);
      config.set("playlists", existingPlaylists);
      logger.info("SyncService", "Playlist deleted", { playlistId });
      return true;
    }

    return false;
  }
}

// Singleton instance
let syncServiceInstance: SyncService | null = null;

export function getSyncService(): SyncService {
  if (!syncServiceInstance) {
    syncServiceInstance = new SyncService();
  }
  return syncServiceInstance;
}

// Export for testing
export { normalizeYtmPlaylistId };
