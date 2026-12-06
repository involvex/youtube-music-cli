// Playlist list component
import { Box, Text, useInput } from "ink";
import { useCallback, useMemo, useState } from "react";

import { isEscapeKey, useKeyBinding } from "../../hooks/useKeyboard.ts";
import { useKeyboardBlocker } from "../../hooks/useKeyboardBlocker.tsx";
import { useNavigation } from "../../hooks/useNavigation.ts";
import { usePlayer } from "../../hooks/usePlayer.ts";
import { usePlaylist } from "../../hooks/usePlaylist.ts";
import { useTerminalSize } from "../../hooks/useTerminalSize.ts";
import { useTheme } from "../../hooks/useTheme.ts";
import { getDownloadQueueService } from "../../services/download/download-queue.service.ts";
import { getDownloadService } from "../../services/download/download.service.ts";
import { formatDownloadQueuedMessage } from "../../utils/download-queue-message.ts";
import { useHistory } from "../../stores/history.store.tsx";
import { formatTime, truncate } from "../../utils/format.ts";
import { resolveKeybinding } from "../../utils/keybinding-resolver.ts";
import {
  computePlaylistStats,
  formatPlaylistStatsSummary,
} from "../../utils/playlist-stats.ts";

export default function PlaylistList() {
  const { theme } = useTheme();
  const { playQueue, startRadio, addToQueue, playNext } = usePlayer();
  const { dispatch } = useNavigation();
  const { columns, rows } = useTerminalSize();
  const downloadService = getDownloadService();
  const downloadQueue = getDownloadQueueService();
  const { playlists, createPlaylist, renamePlaylist, deletePlaylist } =
    usePlaylist();
  const { history } = useHistory();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lastCreated, setLastCreated] = useState<string | null>(null);
  const [renamingPlaylistId, setRenamingPlaylistId] = useState<string | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState("");
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);
  const [isEnqueueing, setIsEnqueueing] = useState(false);
  const [radioStatus, setRadioStatus] = useState<string | null>(null);
  const [playStatus, setPlayStatus] = useState<string | null>(null);
  const [viewingPlaylistId, setViewingPlaylistId] = useState<string | null>(
    null,
  );
  const [trackIndex, setTrackIndex] = useState(0);
  const isRenaming = renamingPlaylistId !== null;
  useKeyboardBlocker(isRenaming);

  const selectedPlaylist = playlists[selectedIndex];
  const selectedTracks = useMemo(
    () => selectedPlaylist?.tracks ?? [],
    [selectedPlaylist],
  );
  // Derive the view state from the selection so changing playlists closes it
  // without a state-syncing effect.
  const viewingTracks =
    viewingPlaylistId !== null &&
    viewingPlaylistId === selectedPlaylist?.playlistId;

  const handleCreate = useCallback(() => {
    if (viewingTracks || isRenaming) return;
    const name = `Playlist ${playlists.length + 1}`;
    const playlist = createPlaylist(name);
    setLastCreated(playlist.name);
    setSelectedIndex(playlists.length);
  }, [createPlaylist, isRenaming, playlists.length, viewingTracks]);

  const navigateUp = useCallback(() => {
    if (isRenaming) return;
    if (viewingTracks) {
      setTrackIndex(prev => Math.max(0, prev - 1));
      return;
    }
    setSelectedIndex(prev => Math.max(0, prev - 1));
  }, [isRenaming, viewingTracks]);

  const navigateDown = useCallback(() => {
    if (isRenaming) return;
    if (viewingTracks) {
      setTrackIndex(prev =>
        Math.min(
          selectedTracks.length === 0 ? 0 : selectedTracks.length - 1,
          prev + 1,
        ),
      );
      return;
    }
    setSelectedIndex(prev =>
      Math.min(playlists.length === 0 ? 0 : playlists.length - 1, prev + 1),
    );
  }, [isRenaming, playlists.length, viewingTracks, selectedTracks.length]);

  const startPlaylist = useCallback(() => {
    if (isRenaming || viewingTracks) return;
    const playlist = playlists[selectedIndex];
    if (!playlist) return;
    if (playlist.tracks.length === 0) {
      setPlayStatus(`"${playlist.name}" has no tracks.`);
      return;
    }
    const firstTrack = playlist.tracks[0];
    if (!firstTrack) return;
    setPlayStatus(`Playing "${playlist.name}"`);
    playQueue([...playlist.tracks], firstTrack, 0);
  }, [playQueue, playlists, selectedIndex, isRenaming, viewingTracks]);

  const playSelectedTrack = useCallback(() => {
    const track = selectedTracks[trackIndex];
    if (!track || !selectedPlaylist) return;
    playQueue([...selectedTracks], track, trackIndex);
  }, [playQueue, selectedPlaylist, selectedTracks, trackIndex]);

  const enqueueSelectedTrack = useCallback(() => {
    const track = selectedTracks[trackIndex];
    if (!track || !viewingTracks) return;
    addToQueue(track);
  }, [addToQueue, selectedTracks, trackIndex, viewingTracks]);

  const playNextSelectedTrack = useCallback(() => {
    const track = selectedTracks[trackIndex];
    if (!track || !viewingTracks) return;
    playNext(track);
  }, [playNext, selectedTracks, trackIndex, viewingTracks]);

  const toggleTrackList = useCallback(() => {
    const playlist = playlists[selectedIndex];
    if (!playlist || isRenaming) return;
    if (viewingTracks) {
      setViewingPlaylistId(null);
      setTrackIndex(0);
      return;
    }
    if (playlist.tracks.length === 0) {
      setRadioStatus(`"${playlist.name}" has no tracks.`);
      return;
    }
    setViewingPlaylistId(playlist.playlistId);
    setTrackIndex(0);
  }, [isRenaming, playlists, selectedIndex, viewingTracks]);

  const selectCurrent = useCallback(() => {
    if (isRenaming) return;
    if (viewingTracks) {
      playSelectedTrack();
      return;
    }
    startPlaylist();
  }, [isRenaming, playSelectedTrack, startPlaylist, viewingTracks]);

  // Endless radio-like playback seeded from the selected saved playlist:
  // shuffled playlist queue first, then autoplay extends with related tracks.
  const startPlaylistRadio = useCallback(() => {
    if (isRenaming || viewingTracks) return;
    const playlist = playlists[selectedIndex];
    if (!playlist) return;
    if (playlist.tracks.length === 0) {
      setRadioStatus(`"${playlist.name}" has no tracks to radio from.`);
      return;
    }
    setRadioStatus(`Starting radio from "${playlist.name}"...`);
    void startRadio({
      type: "local-playlist",
      id: playlist.playlistId,
      name: playlist.name,
    }).then(success => {
      setRadioStatus(
        success
          ? `Playing radio from "${playlist.name}".`
          : `Could not start radio from "${playlist.name}".`,
      );
    });
  }, [playlists, selectedIndex, isRenaming, startRadio, viewingTracks]);

  const handleRename = useCallback(() => {
    if (viewingTracks || isRenaming) return;
    const playlist = playlists[selectedIndex];
    if (!playlist) return;
    setRenamingPlaylistId(playlist.playlistId);
    setRenameValue(playlist.name);
  }, [isRenaming, playlists, selectedIndex, viewingTracks]);

  const handleRenameSubmit = useCallback(
    (value: string) => {
      if (!renamingPlaylistId) return;
      const trimmedValue = value.trim() || `Playlist ${selectedIndex + 1}`;
      renamePlaylist(renamingPlaylistId, trimmedValue);
      setRenamingPlaylistId(null);
      setRenameValue("");
    },
    [renamePlaylist, renamingPlaylistId, selectedIndex],
  );

  const cancelRename = useCallback(() => {
    setRenamingPlaylistId(null);
    setRenameValue("");
  }, []);

  const handleBack = useCallback(() => {
    if (renamingPlaylistId) {
      cancelRename();
      return;
    }
    if (viewingTracks) {
      setViewingPlaylistId(null);
      setTrackIndex(0);
      return;
    }
    dispatch({ category: "GO_BACK" });
  }, [cancelRename, dispatch, renamingPlaylistId, viewingTracks]);

  const handleDelete = useCallback(() => {
    if (isRenaming || viewingTracks) return;
    const playlist = playlists[selectedIndex];
    if (!playlist) return;
    deletePlaylist(playlist.playlistId);
    setSelectedIndex(prev => Math.max(0, prev - 1));
  }, [deletePlaylist, isRenaming, playlists, selectedIndex, viewingTracks]);

  const handleDownload = useCallback(async () => {
    if (isRenaming || viewingTracks || isEnqueueing) return;
    const playlist = playlists[selectedIndex];
    if (!playlist) return;

    const config = downloadService.getConfig();
    if (!config.enabled) {
      setDownloadStatus(
        "Downloads are disabled. Enable Download Feature in Settings.",
      );
      return;
    }

    const target = downloadService.resolvePlaylistTarget(playlist);
    if (target.tracks.length === 0) {
      setDownloadStatus(`No tracks to download in "${playlist.name}".`);
      return;
    }

    try {
      setIsEnqueueing(true);
      const { queuePosition } = await downloadQueue.enqueue(
        target.name,
        target.tracks,
      );
      setDownloadStatus(
        formatDownloadQueuedMessage({
          name: target.name,
          trackCount: target.tracks.length,
          queuePosition,
        }),
      );
    } catch (error) {
      setDownloadStatus(
        error instanceof Error ? error.message : "Failed to queue download.",
      );
    } finally {
      setIsEnqueueing(false);
    }
  }, [
    downloadQueue,
    downloadService,
    isEnqueueing,
    isRenaming,
    playlists,
    selectedIndex,
    viewingTracks,
  ]);

  // Rename typing via Ink useInput (no ink-text-input): avoids a second
  // focused TextInput + chalk.inverse cursor that can freeze Windows Terminal.
  useInput(
    (input, key) => {
      if (isEscapeKey(input, key)) {
        cancelRename();
        return;
      }
      if (key.return) {
        handleRenameSubmit(renameValue);
        return;
      }
      if (key.backspace || key.delete) {
        setRenameValue(prev => prev.slice(0, -1));
        return;
      }
      if (key.ctrl || key.meta || key.upArrow || key.downArrow || key.tab) {
        return;
      }
      if (input && input.length === 1 && input >= " ") {
        setRenameValue(prev => prev + input);
      }
    },
    { isActive: isRenaming },
  );

  useKeyBinding(resolveKeybinding("UP"), navigateUp);
  useKeyBinding(resolveKeybinding("DOWN"), navigateDown);
  useKeyBinding(resolveKeybinding("SELECT"), selectCurrent);
  useKeyBinding(["t"], toggleTrackList);
  useKeyBinding(resolveKeybinding("ADD_TO_QUEUE"), enqueueSelectedTrack);
  useKeyBinding(resolveKeybinding("PLAY_NEXT"), playNextSelectedTrack);
  useKeyBinding(["r"], handleRename);
  useKeyBinding(resolveKeybinding("CREATE_MIX"), startPlaylistRadio);
  useKeyBinding(resolveKeybinding("CREATE_PLAYLIST"), handleCreate);
  useKeyBinding(resolveKeybinding("DELETE_PLAYLIST"), handleDelete);
  useKeyBinding(resolveKeybinding("BACK"), handleBack, { bypassBlock: true });
  useKeyBinding(resolveKeybinding("DOWNLOAD"), () => {
    void handleDownload();
  });

  const maxVisible = Math.max(5, rows - 14);
  const start = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(maxVisible / 2),
      Math.max(0, playlists.length - maxVisible),
    ),
  );
  const indexWidth = String(playlists.length).length;
  const nameWidth = Math.max(12, columns - indexWidth - 18);

  if (viewingTracks && selectedPlaylist) {
    const playlistStats = computePlaylistStats(selectedPlaylist, history);
    const statsLine = formatPlaylistStatsSummary(playlistStats);
    const trackVisible = Math.max(5, rows - 13);
    const trackStart = Math.max(
      0,
      Math.min(
        trackIndex - Math.floor(trackVisible / 2),
        Math.max(0, selectedTracks.length - trackVisible),
      ),
    );
    const visibleTracks = selectedTracks.slice(
      trackStart,
      trackStart + trackVisible,
    );

    return (
      <Box
        flexDirection="column"
        flexGrow={1}
        paddingX={1}
      >
        <Box marginBottom={1}>
          <Text
            bold
            color={theme.colors.primary}
          >
            {truncate(selectedPlaylist.name, Math.max(12, columns - 14))}
          </Text>
          <Text color={theme.colors.dim}>
            {" "}
            ({selectedTracks.length} tracks)
          </Text>
        </Box>
        <Box marginBottom={1}>
          <Text color={theme.colors.dim}>
            {truncate(statsLine, Math.max(20, columns - 4))}
          </Text>
        </Box>

        {selectedTracks.length === 0 ? (
          <Text color={theme.colors.dim}>Playlist is empty</Text>
        ) : (
          <Box
            flexDirection="column"
            height={trackVisible}
            flexShrink={0}
          >
            {visibleTracks.map((track, offset) => {
              const absoluteIndex = trackStart + offset;
              const isSelected = absoluteIndex === trackIndex;
              const rowBackground = isSelected
                ? theme.colors.secondary
                : undefined;
              const artist = track.artists?.[0]?.name ?? "Unknown";
              const duration = track.duration
                ? ` ${formatTime(track.duration)}`
                : "";
              const label = `${String(absoluteIndex + 1).padStart(
                String(selectedTracks.length).length,
              )}. ${track.title} — ${artist}${duration}`;
              return (
                <Box
                  key={`${track.videoId}-${absoluteIndex}`}
                  paddingX={1}
                  backgroundColor={rowBackground}
                  flexShrink={0}
                >
                  <Text
                    color={
                      isSelected ? theme.colors.background : theme.colors.text
                    }
                    bold={isSelected}
                  >
                    {truncate(label, Math.max(20, columns - 4))}
                  </Text>
                </Box>
              );
            })}
          </Box>
        )}

        <Box
          marginTop={1}
          flexDirection="column"
        >
          <Text color={theme.colors.dim}>
            <Text color={theme.colors.text}>Enter</Text> play track |{" "}
            <Text color={theme.colors.text}>w</Text> queue |{" "}
            <Text color={theme.colors.text}>y</Text> play next |{" "}
            <Text color={theme.colors.text}>t</Text> back to playlists |{" "}
            <Text color={theme.colors.text}>Esc</Text> back
          </Text>
        </Box>
      </Box>
    );
  }

  return (
    <Box
      flexDirection="column"
      flexGrow={1}
      paddingX={1}
    >
      <Box marginBottom={1}>
        <Text
          bold
          color={theme.colors.primary}
        >
          Playlists ({playlists.length})
        </Text>
      </Box>

      {playlists.length === 0 ? (
        <Text color={theme.colors.dim}>No playlists yet</Text>
      ) : (
        <Box
          flexDirection="column"
          height={maxVisible}
          overflow="hidden"
          contentOffsetY={start}
          flexShrink={0}
        >
          {playlists.map((playlist, index) => {
            const isSelected = index === selectedIndex;
            const rowIsRenaming =
              renamingPlaylistId === playlist.playlistId && isSelected;
            const rowBackground = isSelected
              ? theme.colors.secondary
              : undefined;
            const trackLabel = `(${playlist.tracks.length} tracks)`;
            const displayName = rowIsRenaming
              ? `${renameValue}_`
              : playlist.name;

            return (
              <Box
                key={playlist.playlistId}
                paddingX={1}
                backgroundColor={rowBackground}
                flexShrink={0}
              >
                <Text
                  color={
                    isSelected ? theme.colors.background : theme.colors.primary
                  }
                  bold={isSelected}
                >
                  {String(index + 1).padStart(indexWidth)}.
                </Text>
                <Text> </Text>
                <Text
                  color={
                    isSelected ? theme.colors.background : theme.colors.text
                  }
                  bold={isSelected}
                >
                  {truncate(displayName, nameWidth)}
                </Text>
                <Text
                  color={
                    isSelected ? theme.colors.background : theme.colors.dim
                  }
                >
                  {" "}
                  {trackLabel}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}

      <Box
        marginTop={1}
        flexDirection="column"
      >
        <Text color={theme.colors.dim}>
          {isRenaming ? (
            <>
              <Text color={theme.colors.text}>Enter</Text> save |{" "}
              <Text color={theme.colors.text}>Esc</Text> cancel
            </>
          ) : (
            <>
              <Text color={theme.colors.text}>Enter</Text> to play |{" "}
              <Text color={theme.colors.text}>t</Text> tracks |{" "}
              <Text color={theme.colors.text}>m</Text> radio |{" "}
              <Text color={theme.colors.text}>r</Text> rename |{" "}
              <Text color={theme.colors.text}>c</Text> create |{" "}
              <Text color={theme.colors.text}>Shift+D</Text> queue download |{" "}
              <Text color={theme.colors.text}>D</Text> delete |{" "}
              <Text color={theme.colors.text}>Esc</Text> back
            </>
          )}
        </Text>
        {lastCreated && (
          <Text color={theme.colors.accent}>Created {lastCreated}</Text>
        )}
        {playStatus && <Text color={theme.colors.accent}>{playStatus}</Text>}
        {downloadStatus && (
          <Text color={theme.colors.accent}>{downloadStatus}</Text>
        )}
        {radioStatus && <Text color={theme.colors.accent}>{radioStatus}</Text>}
      </Box>
    </Box>
  );
}
