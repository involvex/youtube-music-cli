import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  getDownloadQueueService,
  parseDownloadQueueFileContent,
  resetDownloadQueueServiceForTests,
  setDownloadQueueFilePathForTests,
} from "../source/services/download/download-queue.service.ts";
import { formatDownloadQueuedMessage } from "../source/utils/download-queue-message.ts";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForJobs(queue, predicate, timeoutMs = 5000) {
  const started = Date.now();
  while (!predicate(queue.getJobs())) {
    if (Date.now() - started > timeoutMs) {
      const summary = queue
        .getJobs()
        .map(job => `${job.id}:${job.status}`)
        .join(", ");
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for download queue (jobs: ${summary || "none"})`,
      );
    }
    await sleep(5);
  }
}

function track(videoId) {
  return {
    videoId,
    title: videoId,
    artists: [{ artistId: "a", name: "Artist" }],
  };
}

let tempDir = null;

afterEach(async () => {
  // Let any in-flight worker persist settle before deleting the temp dir.
  await sleep(30);
  resetDownloadQueueServiceForTests();
  setDownloadQueueFilePathForTests(null);
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

test("download-queue: parseDownloadQueueFileContent migrates invalid payloads", () => {
  expect(parseDownloadQueueFileContent(null).jobs).toEqual([]);
  expect(parseDownloadQueueFileContent({ jobs: "nope" }).jobs).toEqual([]);
  const parsed = parseDownloadQueueFileContent({
    schemaVersion: 1,
    jobs: [
      {
        id: "dl_1",
        name: "Mix",
        tracks: [track("a")],
        status: "pending",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      { id: "bad" },
    ],
    lastUpdated: "2026-01-01T00:00:00.000Z",
  });
  expect(parsed.jobs).toHaveLength(1);
  expect(parsed.jobs[0].id).toBe("dl_1");
});

test("download-queue: enqueue persists pending jobs and reports queue position", async () => {
  tempDir = mkdtempSync(join(tmpdir(), "ymc-dlq-"));
  const queuePath = join(tempDir, "download-queue.json");
  setDownloadQueueFilePathForTests(queuePath);

  const queue = getDownloadQueueService();
  await queue.hydrate();

  // Stub downloadTracks so the worker does not hit the network.
  const { getDownloadService } =
    await import("../source/services/download/download.service.ts");
  const downloadService = getDownloadService();
  const original = downloadService.downloadTracks.bind(downloadService);
  downloadService.downloadTracks = async () => ({
    downloaded: 1,
    skipped: 0,
    failed: 0,
    cancelled: 0,
    errors: [],
  });

  try {
    const first = await queue.enqueue("One", [track("a")]);
    expect(first.queuePosition).toBe(0);

    // While first may already be active/completed, second should enqueue.
    const second = await queue.enqueue("Two", [track("b"), track("c")]);
    expect(second.job.tracks.map(t => t.videoId)).toEqual(["b", "c"]);

    // Allow worker to drain.
    await sleep(50);

    const raw = JSON.parse(readFileSync(queuePath, "utf8"));
    expect(Array.isArray(raw.jobs)).toBe(true);
    expect(raw.jobs.length).toBeGreaterThanOrEqual(1);
  } finally {
    downloadService.downloadTracks = original;
  }
});

test("download-queue: moveJob reorders only pending jobs", async () => {
  tempDir = mkdtempSync(join(tmpdir(), "ymc-dlq-"));
  setDownloadQueueFilePathForTests(join(tempDir, "download-queue.json"));

  const queue = getDownloadQueueService();
  await queue.hydrate();

  const { getDownloadService } =
    await import("../source/services/download/download.service.ts");
  const downloadService = getDownloadService();
  const original = downloadService.downloadTracks.bind(downloadService);
  // Block the worker so jobs stay pending/active controllably.
  let release;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  downloadService.downloadTracks = async () => {
    await gate;
    return {
      downloaded: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      errors: [],
    };
  };

  try {
    const a = await queue.enqueue("A", [track("a")]);
    const b = await queue.enqueue("B", [track("b")]);
    const c = await queue.enqueue("C", [track("c")]);

    // First job becomes active; B and C stay pending.
    await sleep(20);
    const pendingIds = queue
      .getJobs()
      .filter(job => job.status === "pending")
      .map(job => job.id);
    expect(pendingIds).toContain(b.job.id);
    expect(pendingIds).toContain(c.job.id);

    await queue.moveJob(c.job.id, -1);
    const pendingAfter = queue
      .getJobs()
      .filter(job => job.status === "pending")
      .map(job => job.id);
    expect(pendingAfter[0]).toBe(c.job.id);
    expect(pendingAfter[1]).toBe(b.job.id);

    // Active job cannot be reordered.
    expect(await queue.moveJob(a.job.id, 1)).toBe(false);
  } finally {
    release();
    await sleep(20);
    downloadService.downloadTracks = original;
  }
});

test("download-queue: clearFinished removes completed jobs only", async () => {
  tempDir = mkdtempSync(join(tmpdir(), "ymc-dlq-"));
  setDownloadQueueFilePathForTests(join(tempDir, "download-queue.json"));

  const queue = getDownloadQueueService();
  await queue.hydrate();

  const { getDownloadService } =
    await import("../source/services/download/download.service.ts");
  const downloadService = getDownloadService();
  const original = downloadService.downloadTracks.bind(downloadService);
  downloadService.downloadTracks = async () => ({
    downloaded: 1,
    skipped: 0,
    failed: 0,
    cancelled: 0,
    errors: [],
  });

  try {
    const { job } = await queue.enqueue("Done", [track("z")]);
    await waitForJobs(queue, jobs => {
      const current = jobs.find(item => item.id === job.id);
      return current?.status === "completed";
    });

    const removed = await queue.clearFinished();
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(
      queue
        .getJobs()
        .every(job => job.status === "pending" || job.status === "active"),
    ).toBe(true);
  } finally {
    downloadService.downloadTracks = original;
  }
});

test("download-queue: formatDownloadQueuedMessage mentions manager shortcut", () => {
  expect(
    formatDownloadQueuedMessage({
      name: "Mix",
      trackCount: 3,
      queuePosition: 0,
    }),
  ).toContain("Ctrl+Shift+D");
  expect(
    formatDownloadQueuedMessage({
      name: "Mix",
      trackCount: 3,
      queuePosition: 2,
    }),
  ).toContain("behind 2");
});
