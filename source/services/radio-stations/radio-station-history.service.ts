import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type {
  RadioStation,
  RadioStationHistoryEntry,
  RadioStationHistoryFile,
} from "../../types/radio-station.types.ts";
import type { TopStationStats } from "../../types/stats.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import { logger } from "../logger/logger.service.ts";

const HISTORY_FILE = join(CONFIG_DIR, "radio-station-history.json");
const SCHEMA_VERSION = 1;
const MAX_PLAY_LOG = 5000;
const MAX_RECENTS = 30;

let historyPathOverride: string | null = null;
let hydrated = false;
let historyEntries: RadioStationHistoryEntry[] = [];

export function setRadioStationHistoryPathForTests(path: string | null): void {
  historyPathOverride = path;
}

export function resetRadioStationHistoryForTests(): void {
  hydrated = false;
  historyEntries = [];
}

function getHistoryPath(): string {
  return historyPathOverride ?? HISTORY_FILE;
}

function isRadioStation(value: unknown): value is RadioStation {
  if (!value || typeof value !== "object") {
    return false;
  }

  const station = value as RadioStation;
  return (
    typeof station.id === "string" &&
    station.id.length > 0 &&
    typeof station.name === "string" &&
    station.name.length > 0 &&
    typeof station.streamUrl === "string" &&
    station.streamUrl.startsWith("http")
  );
}

function readHistoryFile(): RadioStationHistoryEntry[] {
  const path = getHistoryPath();
  if (!existsSync(path)) {
    return [];
  }

  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!raw || typeof raw !== "object") {
      return [];
    }

    const file = raw as Partial<RadioStationHistoryFile>;
    if (!Array.isArray(file.entries)) {
      return [];
    }

    return file.entries.filter(entry => {
      if (!entry || typeof entry !== "object") {
        return false;
      }
      const row = entry as RadioStationHistoryEntry;
      return (
        typeof row.playedAt === "string" &&
        row.playedAt.length > 0 &&
        isRadioStation(row.station)
      );
    });
  } catch (error) {
    logger.warn("RadioStationHistory", "Failed to read history", {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

function writeHistoryFile(entries: RadioStationHistoryEntry[]): void {
  const path = getHistoryPath();
  const dir = join(path, "..");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const payload: RadioStationHistoryFile = {
    schemaVersion: SCHEMA_VERSION,
    entries,
    lastUpdated: new Date().toISOString(),
  };
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    renameSync(tmp, path);
  } catch (error) {
    try {
      if (existsSync(tmp)) {
        unlinkSync(tmp);
      }
    } catch {
      // ignore cleanup errors
    }
    logger.warn("RadioStationHistory", "Failed to write history", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function hydrateHistory(): readonly RadioStationHistoryEntry[] {
  if (!hydrated) {
    historyEntries = readHistoryFile();
    hydrated = true;
  }
  return historyEntries;
}

export function getRadioStationHistoryEntries(): readonly RadioStationHistoryEntry[] {
  return hydrateHistory();
}

export function getRadioStationHistory(): readonly RadioStation[] {
  const seen = new Set<string>();
  const unique: RadioStation[] = [];

  for (const entry of hydrateHistory()) {
    if (seen.has(entry.station.id)) {
      continue;
    }
    seen.add(entry.station.id);
    unique.push(entry.station);
    if (unique.length >= MAX_RECENTS) {
      break;
    }
  }

  return unique;
}

export function getRadioStationTuneIns(limit: number = 10): TopStationStats[] {
  return computeStationTuneIns(hydrateHistory(), "radio", limit);
}

export function getLiveStreamTuneIns(limit: number = 10): TopStationStats[] {
  return computeStationTuneIns(hydrateHistory(), "live", limit);
}

export function computeStationTuneIns(
  entries: readonly RadioStationHistoryEntry[],
  kind: "radio" | "live" | "all" = "all",
  limit: number = 10,
): TopStationStats[] {
  const map = new Map<string, { station: RadioStation; tuneIns: number }>();

  for (const entry of entries) {
    const isLive = entry.station.source === "live-catalog";
    if (kind === "radio" && isLive) {
      continue;
    }
    if (kind === "live" && !isLive) {
      continue;
    }

    const existing = map.get(entry.station.id);
    if (existing) {
      existing.tuneIns++;
      existing.station = entry.station;
    } else {
      map.set(entry.station.id, {
        station: entry.station,
        tuneIns: 1,
      });
    }
  }

  return [...map.values()]
    .sort((a, b) => b.tuneIns - a.tuneIns)
    .slice(0, limit);
}

export function recordRadioStationPlay(station: RadioStation): void {
  hydrateHistory();
  const playedAt = new Date().toISOString();
  historyEntries = [{ station, playedAt }, ...historyEntries].slice(
    0,
    MAX_PLAY_LOG,
  );
  writeHistoryFile(historyEntries);
}
