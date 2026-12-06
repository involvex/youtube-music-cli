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
import { CONFIG_DIR } from "../../utils/constants.ts";
import { logger } from "../logger/logger.service.ts";

const HISTORY_FILE = join(CONFIG_DIR, "radio-station-history.json");
const SCHEMA_VERSION = 1;
const MAX_ENTRIES = 30;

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

export function getRadioStationHistory(): readonly RadioStation[] {
  return hydrateHistory().map(entry => entry.station);
}

export function recordRadioStationPlay(station: RadioStation): void {
  hydrateHistory();
  const playedAt = new Date().toISOString();
  const withoutDupes = historyEntries.filter(
    entry => entry.station.id !== station.id,
  );
  historyEntries = [{ station, playedAt }, ...withoutDupes].slice(
    0,
    MAX_ENTRIES,
  );
  writeHistoryFile(historyEntries);
}
