import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Track } from "../../types/youtube-music.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import {
  loadPlayerState,
  savePlayerState,
} from "../player-state/player-state.service.ts";

export interface QueueSnapshot {
  name: string;
  tracks: Track[];
  savedAt: string;
}

interface QueueSnapshotFile {
  schemaVersion: number;
  snapshots: QueueSnapshot[];
}

const SCHEMA_VERSION = 1;
let snapshotsPathOverride: string | null = null;

function snapshotsPath(): string {
  return snapshotsPathOverride ?? join(CONFIG_DIR, "queue-snapshots.json");
}

export function setQueueSnapshotsPathForTests(path: string | null): void {
  snapshotsPathOverride = path;
}

function sanitizeName(name: string): string {
  return name.trim();
}

async function readSnapshotFile(): Promise<QueueSnapshotFile> {
  const path = snapshotsPath();
  if (!existsSync(path)) {
    return { schemaVersion: SCHEMA_VERSION, snapshots: [] };
  }
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as QueueSnapshotFile;
    if (!parsed || !Array.isArray(parsed.snapshots)) {
      return { schemaVersion: SCHEMA_VERSION, snapshots: [] };
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      snapshots: parsed.snapshots.filter(
        snapshot =>
          typeof snapshot?.name === "string" && Array.isArray(snapshot.tracks),
      ),
    };
  } catch {
    return { schemaVersion: SCHEMA_VERSION, snapshots: [] };
  }
}

async function writeSnapshotFile(file: QueueSnapshotFile): Promise<void> {
  const path = snapshotsPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(file, null, 2), "utf8");
}

export async function listQueueSnapshots(): Promise<QueueSnapshot[]> {
  const file = await readSnapshotFile();
  return file.snapshots;
}

export async function saveQueueSnapshot(
  name: string,
  tracks: Track[],
): Promise<QueueSnapshot> {
  const snapshotName = sanitizeName(name);
  if (!snapshotName) {
    throw new Error("Snapshot name is required.");
  }
  if (tracks.length === 0) {
    throw new Error("Cannot save an empty queue snapshot.");
  }

  const file = await readSnapshotFile();
  const snapshot: QueueSnapshot = {
    name: snapshotName,
    tracks,
    savedAt: new Date().toISOString(),
  };
  const index = file.snapshots.findIndex(
    entry => entry.name.toLowerCase() === snapshotName.toLowerCase(),
  );
  if (index >= 0) {
    file.snapshots[index] = snapshot;
  } else {
    file.snapshots.push(snapshot);
  }
  await writeSnapshotFile(file);
  return snapshot;
}

export async function loadQueueSnapshot(
  name: string,
): Promise<QueueSnapshot | null> {
  const snapshotName = sanitizeName(name).toLowerCase();
  const file = await readSnapshotFile();
  return (
    file.snapshots.find(entry => entry.name.toLowerCase() === snapshotName) ??
    null
  );
}

export async function replacePersistedQueue(tracks: Track[]): Promise<void> {
  const existing = (await loadPlayerState()) ?? undefined;
  const first = tracks[0] ?? null;
  await savePlayerState({
    ...existing,
    currentTrack: first,
    queue: tracks,
    queuePosition: 0,
    progress: 0,
    explicitQueueLength: tracks.length,
  });
}
