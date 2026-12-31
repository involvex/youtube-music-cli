import { existsSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { normalizeDownloadFormat } from "../../types/config.types.ts";
import type {
  DownloadJob,
  DownloadJobProgress,
  DownloadJobStatus,
  PersistedDownloadQueue,
} from "../../types/download-queue.types.ts";
import type { Track } from "../../types/youtube-music.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import { getConfigService } from "../config/config.service.ts";
import { logger } from "../logger/logger.service.ts";
import {
  type DownloadResult,
  getDownloadService,
  isDownloadCancelledError,
} from "./download.service.ts";

const SCHEMA_VERSION = 1;
const MAX_FINISHED_JOBS = 50;

let queueFilePathOverride: string | null = null;

function getQueueFilePath(): string {
  return queueFilePathOverride ?? join(CONFIG_DIR, "download-queue.json");
}

export function setDownloadQueueFilePathForTests(path: string | null): void {
  queueFilePathOverride = path;
}

function emptyQueue(): PersistedDownloadQueue {
  return {
    schemaVersion: SCHEMA_VERSION,
    jobs: [],
    lastUpdated: new Date().toISOString(),
  };
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const track = value as Track;
  return (
    typeof track.videoId === "string" &&
    track.videoId.length > 0 &&
    typeof track.title === "string"
  );
}

function isJob(value: unknown): value is DownloadJob {
  if (!value || typeof value !== "object") return false;
  const job = value as DownloadJob;
  return (
    typeof job.id === "string" &&
    typeof job.name === "string" &&
    Array.isArray(job.tracks) &&
    job.tracks.every(isTrack) &&
    typeof job.status === "string" &&
    typeof job.createdAt === "string" &&
    typeof job.updatedAt === "string"
  );
}

export function parseDownloadQueueFileContent(
  data: unknown,
): PersistedDownloadQueue {
  if (!data || typeof data !== "object") {
    return emptyQueue();
  }

  const raw = data as Partial<PersistedDownloadQueue>;
  const jobs = Array.isArray(raw.jobs)
    ? raw.jobs.filter(isJob).map(job => ({
        ...job,
        // Jobs queued before FLAC/OGG have no format; unknown values coerce.
        format: job.format ? normalizeDownloadFormat(job.format) : undefined,
      }))
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    jobs,
    lastUpdated:
      typeof raw.lastUpdated === "string"
        ? raw.lastUpdated
        : new Date().toISOString(),
  };
}

function createJobId(): string {
  return `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export type DownloadQueueListener = (jobs: DownloadJob[]) => void;

class DownloadQueueService {
  private jobs: DownloadJob[] = [];
  private hydrated = false;
  private processing = false;
  private saveLock: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<DownloadQueueListener>();

  async hydrate(): Promise<void> {
    if (this.hydrated) return;

    const filePath = getQueueFilePath();
    try {
      if (!existsSync(filePath)) {
        this.jobs = [];
        this.hydrated = true;
        return;
      }

      const raw = await readFile(filePath, "utf8");
      const parsed = parseDownloadQueueFileContent(JSON.parse(raw));
      // Interrupted active jobs become pending so they can resume after restart.
      this.jobs = parsed.jobs.map(job =>
        job.status === "active"
          ? {
              ...job,
              status: "pending" as const,
              updatedAt: new Date().toISOString(),
              progress: undefined,
            }
          : job,
      );
      this.hydrated = true;
      this.trimFinished();
      await this.persist();
      void this.kick();
    } catch (error) {
      logger.warn("DownloadQueue", "Failed to hydrate queue; starting empty", {
        error: error instanceof Error ? error.message : String(error),
      });
      this.jobs = [];
      this.hydrated = true;
    }
  }

  subscribe(listener: DownloadQueueListener): () => void {
    this.listeners.add(listener);
    listener(this.getJobs());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getJobs(): DownloadJob[] {
    return this.jobs.map(job => ({
      ...job,
      tracks: job.tracks.map(track => ({ ...track })),
      progress: job.progress ? { ...job.progress } : undefined,
      result: job.result ? { ...job.result } : undefined,
    }));
  }

  getPendingCount(): number {
    return this.jobs.filter(
      job => job.status === "pending" || job.status === "active",
    ).length;
  }

  isProcessing(): boolean {
    return this.processing || this.jobs.some(job => job.status === "active");
  }

  getActiveJob(): DownloadJob | undefined {
    return this.jobs.find(job => job.status === "active");
  }

  /**
   * Enqueue a download job. Starts the worker when idle.
   */
  async enqueue(
    name: string,
    tracks: Track[],
  ): Promise<{ job: DownloadJob; queuePosition: number }> {
    await this.hydrate();

    const uniqueTracks = uniqueByVideoId(tracks);
    if (uniqueTracks.length === 0) {
      throw new Error("No tracks to download.");
    }

    const now = new Date().toISOString();
    const job: DownloadJob = {
      id: createJobId(),
      name: name.trim() || "Download",
      tracks: uniqueTracks.map(track => ({ ...track })),
      // Snapshot the format so later Settings changes (or a restart) cannot
      // silently switch an already-queued job to another format.
      format: normalizeDownloadFormat(getConfigService().get("downloadFormat")),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.push(job);
    await this.persist();
    this.emit();

    const pendingBefore = this.jobs.filter(
      item =>
        (item.status === "pending" || item.status === "active") &&
        item.id !== job.id,
    ).length;

    void this.kick();

    return { job, queuePosition: pendingBefore };
  }

  /**
   * Cancel the active job (and its underlying DownloadService batch).
   * Final status is written by the worker when downloadTracks settles.
   */
  cancelActive(): boolean {
    return getDownloadService().cancel();
  }

  /**
   * Remove a pending/finished job, or cancel+remove if active.
   */
  async removeJob(jobId: string): Promise<boolean> {
    await this.hydrate();
    const index = this.jobs.findIndex(job => job.id === jobId);
    if (index < 0) return false;

    const job = this.jobs[index]!;
    if (job.status === "active") {
      getDownloadService().cancel();
    }

    this.jobs.splice(index, 1);
    await this.persist();
    this.emit();
    return true;
  }

  /**
   * Move a pending job up (-1) or down (+1) among pending jobs.
   */
  async moveJob(jobId: string, direction: -1 | 1): Promise<boolean> {
    await this.hydrate();
    const pendingIndexes = this.jobs
      .map((job, index) => (job.status === "pending" ? index : -1))
      .filter(index => index >= 0);

    const position = pendingIndexes.findIndex(
      index => this.jobs[index]?.id === jobId,
    );
    if (position < 0) return false;

    const swapPosition = position + direction;
    if (swapPosition < 0 || swapPosition >= pendingIndexes.length) {
      return false;
    }

    const from = pendingIndexes[position]!;
    const to = pendingIndexes[swapPosition]!;
    const tmp = this.jobs[from]!;
    this.jobs[from] = this.jobs[to]!;
    this.jobs[to] = tmp;

    await this.persist();
    this.emit();
    return true;
  }

  async clearFinished(): Promise<number> {
    await this.hydrate();
    const before = this.jobs.length;
    this.jobs = this.jobs.filter(
      job => job.status === "pending" || job.status === "active",
    );
    const removed = before - this.jobs.length;
    if (removed > 0) {
      await this.persist();
      this.emit();
    }
    return removed;
  }

  private updateJob(
    jobId: string,
    patch: Partial<DownloadJob>,
  ): DownloadJob | undefined {
    const index = this.jobs.findIndex(job => job.id === jobId);
    if (index < 0) return undefined;
    const next = { ...this.jobs[index]!, ...patch };
    this.jobs[index] = next;
    return next;
  }

  private trimFinished(): void {
    const finishedIndexes: number[] = [];
    for (let i = 0; i < this.jobs.length; i++) {
      const status = this.jobs[i]!.status;
      if (
        status === "completed" ||
        status === "failed" ||
        status === "cancelled"
      ) {
        finishedIndexes.push(i);
      }
    }

    if (finishedIndexes.length <= MAX_FINISHED_JOBS) return;

    const removeCount = finishedIndexes.length - MAX_FINISHED_JOBS;
    const removeSet = new Set(finishedIndexes.slice(0, removeCount));
    this.jobs = this.jobs.filter((_, index) => !removeSet.has(index));
  }

  private emit(): void {
    const snapshot = this.getJobs();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        logger.warn("DownloadQueue", "Listener threw", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private async persist(): Promise<void> {
    const filePath = getQueueFilePath();
    const payload: PersistedDownloadQueue = {
      schemaVersion: SCHEMA_VERSION,
      jobs: this.jobs,
      lastUpdated: new Date().toISOString(),
    };

    const current = this.saveLock;
    let release = () => {};
    this.saveLock = new Promise<void>(resolve => {
      release = resolve;
    });
    await current.catch(() => {});

    try {
      await mkdir(dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(
        tempPath,
        `${JSON.stringify(payload, null, 2)}\n`,
        "utf8",
      );
      try {
        await rename(tempPath, filePath);
      } catch {
        await writeFile(
          filePath,
          `${JSON.stringify(payload, null, 2)}\n`,
          "utf8",
        );
        await unlink(tempPath).catch(() => {});
      }
    } catch (error) {
      logger.error("DownloadQueue", "Failed to persist queue", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      release();
    }
  }

  private async kick(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      await this.hydrate();
      while (true) {
        const next = this.jobs.find(job => job.status === "pending");
        if (!next) break;
        await this.runJob(next.id);
      }
    } finally {
      this.processing = false;
    }
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.jobs.find(item => item.id === jobId);
    if (!job || job.status !== "pending") return;

    this.updateJob(jobId, {
      status: "active",
      updatedAt: new Date().toISOString(),
      error: undefined,
    });
    await this.persist();
    this.emit();

    try {
      const result = await getDownloadService().downloadTracks(job.tracks, {
        format: job.format,
        onProgress: info => {
          const progress: DownloadJobProgress = {
            current: info.current,
            total: info.total,
            trackTitle: info.track.title,
            phase: info.phase,
            error: info.error,
          };
          this.updateJob(jobId, {
            progress,
            updatedAt: new Date().toISOString(),
          });
          this.emit();
        },
      });

      const status: DownloadJobStatus =
        result.cancelled > 0 && result.downloaded === 0 && result.failed === 0
          ? "cancelled"
          : result.failed > 0 && result.downloaded === 0
            ? "failed"
            : "completed";

      this.updateJob(jobId, {
        status,
        result: summarize(result),
        progress: undefined,
        updatedAt: new Date().toISOString(),
        error:
          status === "failed"
            ? (result.errors[0] ?? "Download failed.")
            : undefined,
      });
    } catch (error) {
      if (isDownloadCancelledError(error)) {
        this.updateJob(jobId, {
          status: "cancelled",
          progress: undefined,
          updatedAt: new Date().toISOString(),
        });
      } else {
        const message =
          error instanceof Error ? error.message : "Download failed.";
        this.updateJob(jobId, {
          status: "failed",
          error: message,
          progress: undefined,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    this.trimFinished();
    await this.persist();
    this.emit();
  }
}

function summarize(result: DownloadResult): DownloadJob["result"] {
  return {
    downloaded: result.downloaded,
    skipped: result.skipped,
    failed: result.failed,
    cancelled: result.cancelled,
  };
}

function uniqueByVideoId(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const unique: Track[] = [];
  for (const track of tracks) {
    if (!track?.videoId || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    unique.push(track);
  }
  return unique;
}

let instance: DownloadQueueService | null = null;

export function getDownloadQueueService(): DownloadQueueService {
  if (!instance) {
    instance = new DownloadQueueService();
  }
  return instance;
}

export function resetDownloadQueueServiceForTests(): void {
  instance = null;
}

export { DownloadQueueService };
