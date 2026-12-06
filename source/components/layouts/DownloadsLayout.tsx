import { Box, Text } from "ink";
import { useCallback, useEffect, useState } from "react";

import { useKeyBinding } from "../../hooks/useKeyboard.ts";
import { useNavigation } from "../../hooks/useNavigation.ts";
import { useTerminalSize } from "../../hooks/useTerminalSize.ts";
import { useTheme } from "../../hooks/useTheme.ts";
import { getDownloadQueueService } from "../../services/download/download-queue.service.ts";
import type { DownloadJob } from "../../types/download-queue.types.ts";
import { truncate } from "../../utils/format.ts";
import { ICONS } from "../../utils/icons.ts";
import { resolveKeybinding } from "../../utils/keybinding-resolver.ts";

function statusLabel(job: DownloadJob): string {
  switch (job.status) {
    case "pending":
      return "pending";
    case "active": {
      if (!job.progress) return "active";
      return `${job.progress.current}/${job.progress.total} ${job.progress.phase}`;
    }
    case "completed": {
      const result = job.result;
      if (!result) return "done";
      return `done +${result.downloaded}/skip ${result.skipped}/fail ${result.failed}`;
    }
    case "failed":
      return `failed${job.error ? `: ${job.error}` : ""}`;
    case "cancelled":
      return "cancelled";
    default: {
      const _exhaustive: never = job.status;
      return String(_exhaustive);
    }
  }
}

export default function DownloadsLayout() {
  const { theme } = useTheme();
  const { dispatch } = useNavigation();
  const { columns, rows } = useTerminalSize();
  const queue = getDownloadQueueService();

  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void queue.hydrate();
    return queue.subscribe(next => {
      setJobs(next);
      setSelectedIndex(prev => {
        if (next.length === 0) return 0;
        return Math.min(prev, next.length - 1);
      });
    });
  }, [queue]);

  const navigateUp = useCallback(() => {
    setSelectedIndex(prev => Math.max(0, prev - 1));
  }, []);

  const navigateDown = useCallback(() => {
    setSelectedIndex(prev => Math.min(Math.max(jobs.length - 1, 0), prev + 1));
  }, [jobs.length]);

  const goBack = useCallback(() => {
    dispatch({ category: "GO_BACK" });
  }, [dispatch]);

  const cancelOrRemove = useCallback(() => {
    const job = jobs[selectedIndex];
    if (!job) return;

    if (job.status === "active") {
      queue.cancelActive();
      setStatus(`Cancelling "${job.name}"...`);
      return;
    }

    void queue.removeJob(job.id).then(removed => {
      if (removed) {
        setStatus(`Removed "${job.name}".`);
      }
    });
  }, [jobs, queue, selectedIndex]);

  const moveUp = useCallback(() => {
    const job = jobs[selectedIndex];
    if (!job || job.status !== "pending") {
      setStatus("Only pending jobs can be reordered.");
      return;
    }
    void queue.moveJob(job.id, -1).then(moved => {
      if (moved) {
        setSelectedIndex(prev => Math.max(0, prev - 1));
        setStatus(`Moved "${job.name}" up.`);
      }
    });
  }, [jobs, queue, selectedIndex]);

  const moveDown = useCallback(() => {
    const job = jobs[selectedIndex];
    if (!job || job.status !== "pending") {
      setStatus("Only pending jobs can be reordered.");
      return;
    }
    void queue.moveJob(job.id, 1).then(moved => {
      if (moved) {
        setSelectedIndex(prev => Math.min(jobs.length - 1, prev + 1));
        setStatus(`Moved "${job.name}" down.`);
      }
    });
  }, [jobs, queue, selectedIndex]);

  const clearFinished = useCallback(() => {
    void queue.clearFinished().then(removed => {
      setStatus(
        removed > 0
          ? `Cleared ${removed} finished job(s).`
          : "No finished jobs to clear.",
      );
    });
  }, [queue]);

  useKeyBinding(resolveKeybinding("BACK"), goBack);
  useKeyBinding(resolveKeybinding("UP"), navigateUp);
  useKeyBinding(resolveKeybinding("DOWN"), navigateDown);
  useKeyBinding(resolveKeybinding("DECREASE_RESULTS"), moveUp);
  useKeyBinding(resolveKeybinding("INCREASE_RESULTS"), moveDown);
  useKeyBinding(["x", "delete", "backspace"], cancelOrRemove);
  useKeyBinding(["c"], clearFinished);
  useKeyBinding(resolveKeybinding("DOWNLOAD"), () => {
    if (queue.isProcessing()) {
      queue.cancelActive();
      setStatus("Cancelling active download...");
    }
  });

  const maxVisible = Math.max(5, Math.floor((rows - 12) / 1));
  const start = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(maxVisible / 2),
      Math.max(0, jobs.length - maxVisible),
    ),
  );
  const visible = jobs.slice(start, start + maxVisible);
  const width = Math.max(40, columns - 6);

  return (
    <Box
      flexDirection="column"
      paddingX={1}
    >
      <Box marginBottom={1}>
        <Text
          bold
          color={theme.colors.primary}
        >
          {ICONS.FILE_DOWNLOAD} Download Manager
        </Text>
      </Box>

      {jobs.length === 0 ? (
        <Box flexDirection="column">
          <Text color={theme.colors.dim}>
            Queue is empty. Press Shift+D on a track, playlist, or search result
            to enqueue.
          </Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          {visible.map((job, offset) => {
            const index = start + offset;
            const selected = index === selectedIndex;
            const marker = selected ? ICONS.PLAY : " ";
            const line = truncate(
              `${marker} [${job.status}] ${job.name} (${job.tracks.length}) — ${statusLabel(job)}`,
              width,
            );
            return (
              <Box key={job.id}>
                <Text
                  color={
                    selected
                      ? theme.colors.primary
                      : job.status === "active"
                        ? theme.colors.success
                        : theme.colors.text
                  }
                  bold={selected || job.status === "active"}
                >
                  {line}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}

      {status ? (
        <Box marginTop={1}>
          <Text color={theme.colors.dim}>{status}</Text>
        </Box>
      ) : null}

      <Box marginTop={1}>
        <Text color={theme.colors.dim}>
          ↑↓ navigate | [ ] reorder pending | x cancel/remove | c clear finished
          | Shift+D cancel active | Esc back
        </Text>
      </Box>
    </Box>
  );
}
