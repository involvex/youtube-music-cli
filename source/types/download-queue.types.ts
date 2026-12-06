import type { Track } from "./youtube-music.types.ts";

export type DownloadJobStatus =
  "pending" | "active" | "completed" | "failed" | "cancelled";

export type DownloadJobProgress = {
  current: number;
  total: number;
  trackTitle: string;
  phase: "start" | "done" | "skip" | "fail" | "cancel";
  error?: string;
};

export type DownloadJob = {
  id: string;
  name: string;
  tracks: Track[];
  status: DownloadJobStatus;
  createdAt: string;
  updatedAt: string;
  progress?: DownloadJobProgress;
  result?: {
    downloaded: number;
    skipped: number;
    failed: number;
    cancelled: number;
  };
  error?: string;
};

export type PersistedDownloadQueue = {
  schemaVersion: number;
  jobs: DownloadJob[];
  lastUpdated: string;
};
