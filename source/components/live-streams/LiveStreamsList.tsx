import { Box, Text } from "ink";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useKeyBinding } from "../../hooks/useKeyboard.ts";
import { useNavigation } from "../../hooks/useNavigation.ts";
import { usePlayer } from "../../hooks/usePlayer.ts";
import { useTerminalSize } from "../../hooks/useTerminalSize.ts";
import { useTheme } from "../../hooks/useTheme.ts";
import {
  getLiveStreams,
  toRadioStation,
} from "../../services/live-streams/live-streams.service.ts";
import {
  getLiveRecordingService,
  type RecordingInfo,
} from "../../services/recording/live-recording.service.ts";
import { truncate } from "../../utils/format.ts";
import { resolveKeybinding } from "../../utils/keybinding-resolver.ts";

function formatElapsed(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

type RecordStatus = { text: string; isError: boolean };

export default function LiveStreamsList() {
  const { theme } = useTheme();
  const { playStream, state: playerState } = usePlayer();
  const { dispatch } = useNavigation();
  const { columns, rows: termRows } = useTerminalSize();
  const streams = useMemo(() => getLiveStreams(), []);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recordingService] = useState(getLiveRecordingService);
  const [activeRecording, setActiveRecording] = useState<RecordingInfo | null>(
    null,
  );
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [recordStatus, setRecordStatus] = useState<RecordStatus | null>(null);
  const isRecording = activeRecording !== null;

  useEffect(() => {
    const poll = (): void => {
      setActiveRecording(recordingService.getActiveRecording());
      setNowMs(Date.now());
    };
    poll();
    const timer = setInterval(poll, 500);
    return () => {
      clearInterval(timer);
    };
  }, [recordingService]);

  const navigateUp = useCallback(() => {
    setSelectedIndex(prev => (prev > 0 ? prev - 1 : streams.length - 1));
  }, [streams.length]);

  const navigateDown = useCallback(() => {
    setSelectedIndex(prev => (prev < streams.length - 1 ? prev + 1 : 0));
  }, [streams.length]);

  const playSelected = useCallback(() => {
    const entry = streams[selectedIndex];
    if (!entry) {
      return;
    }
    playStream(toRadioStation(entry));
  }, [streams, selectedIndex, playStream]);

  const goBack = useCallback(() => {
    dispatch({ category: "GO_BACK" });
  }, [dispatch]);

  const toggleRecording = useCallback(async () => {
    if (recordingService.isRecording()) {
      setRecordStatus({ text: "Stopping recording…", isError: false });
      const result = await recordingService.stop();
      if (result?.filePath) {
        setRecordStatus({
          text: `⏺ Saved recording: ${result.filePath}`,
          isError: false,
        });
      } else if (result?.status === "error") {
        setRecordStatus({
          text: result.error ?? "Recording failed.",
          isError: true,
        });
      } else {
        setRecordStatus({ text: "Recording stopped.", isError: false });
      }
      setActiveRecording(null);
      return;
    }

    const entry = streams[selectedIndex];
    if (!entry) {
      return;
    }
    try {
      const session = await recordingService.start({
        name: entry.name,
        url: entry.url,
        sourceTag: entry.id,
      });
      setActiveRecording({
        name: session.name,
        url: session.url,
        sourceTag: session.sourceTag,
        outputDirectory: session.outputDirectory,
        outputBase: session.outputBase,
        startedAt: session.startedAt,
        pid: session.pid,
      });
      setRecordStatus({
        text: `⏺ Recording ${entry.name}… (Ctrl+Shift+R stops)`,
        isError: false,
      });
    } catch (error) {
      setRecordStatus({
        text: error instanceof Error ? error.message : "Recording failed.",
        isError: true,
      });
    }
  }, [recordingService, streams, selectedIndex]);

  useKeyBinding(resolveKeybinding("UP"), navigateUp);
  useKeyBinding(resolveKeybinding("DOWN"), navigateDown);
  useKeyBinding(resolveKeybinding("SELECT"), playSelected);
  useKeyBinding(resolveKeybinding("RECORD_STREAM"), toggleRecording);
  useKeyBinding(resolveKeybinding("BACK"), goBack);

  const recordingElapsed =
    activeRecording && nowMs !== null
      ? formatElapsed(
          (nowMs - new Date(activeRecording.startedAt).getTime()) / 1000,
        )
      : null;

  const maxVisible = Math.max(5, termRows - 14);
  const start = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(maxVisible / 2),
      Math.max(0, streams.length - maxVisible),
    ),
  );
  const nameWidth = Math.max(20, Math.min(48, columns - 36));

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
          Live Streams ({streams.length})
        </Text>
        <Text color={theme.colors.dim}> · yt-dlp / mpv · Enter play</Text>
        {isRecording ? (
          <Text color={theme.colors.error}>
            {" "}
            · ⏺ REC {activeRecording.name} {recordingElapsed}
          </Text>
        ) : null}
      </Box>

      {streams.length === 0 ? (
        <Text color={theme.colors.dim}>No live streams in catalog</Text>
      ) : (
        <Box
          flexDirection="column"
          height={maxVisible}
          overflow="hidden"
          contentOffsetY={start}
          flexShrink={0}
        >
          {streams.map((entry, index) => {
            const isSelected = index === selectedIndex;
            const isPlaying =
              playerState.playbackMode === "stream" &&
              playerState.currentStation?.id === entry.id;
            const isRecordingEntry = activeRecording?.sourceTag === entry.id;
            const tags = entry.tags.join(", ");
            const prefix = isPlaying ? "▶ " : isSelected ? "> " : "  ";

            return (
              <Box
                key={entry.id}
                flexShrink={0}
              >
                <Text
                  bold={isSelected}
                  color={
                    isPlaying
                      ? theme.colors.success
                      : isSelected
                        ? theme.colors.primary
                        : theme.colors.text
                  }
                >
                  {prefix}
                  {truncate(entry.name, nameWidth)}
                </Text>
                <Text color={theme.colors.dim}> · {tags}</Text>
                {isRecordingEntry ? (
                  <Text color={theme.colors.error}> ⏺ REC</Text>
                ) : null}
              </Box>
            );
          })}
        </Box>
      )}

      {recordStatus ? (
        <Box marginTop={1}>
          <Text
            color={
              recordStatus.isError ? theme.colors.error : theme.colors.success
            }
          >
            {truncate(recordStatus.text, Math.max(20, columns - 4))}
          </Text>
        </Box>
      ) : null}

      <Box marginTop={1}>
        <Text color={theme.colors.dim}>
          [↑↓] Select · [Enter] Play · [Ctrl+Shift+R]{" "}
          {isRecording ? "Stop recording" : "Record"} · [Esc] Back
        </Text>
      </Box>
    </Box>
  );
}
