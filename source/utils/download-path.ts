import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { DownloadFormat } from "../types/config.types.ts";
import {
  DOWNLOAD_FORMATS,
  normalizeDownloadFormat,
} from "../types/config.types.ts";

/**
 * Expand ~ / $HOME and resolve to an absolute download directory path.
 * Throws if the input is empty after trim.
 */
export function normalizeDownloadDirectory(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Download folder cannot be empty");
  }

  let expanded = trimmed;
  if (expanded === "~") {
    expanded = os.homedir();
  } else if (expanded.startsWith("~/") || expanded.startsWith("~\\")) {
    expanded = path.join(os.homedir(), expanded.slice(2));
  } else if (expanded.startsWith("$HOME/") || expanded.startsWith("$HOME\\")) {
    expanded = path.join(os.homedir(), expanded.slice("$HOME/".length));
  } else if (expanded === "$HOME") {
    expanded = os.homedir();
  }

  return path.resolve(expanded);
}

/**
 * Normalize a download directory and create it if missing.
 */
export function ensureDownloadDirectory(input: string): string {
  const normalized = normalizeDownloadDirectory(input);
  mkdirSync(normalized, { recursive: true });
  return normalized;
}

/** File extension for a download format — today the format name itself. */
export function getDownloadFormatExtension(format: DownloadFormat): string {
  return normalizeDownloadFormat(format);
}

/** Compact UTC-local timestamp for recording filenames: YYYYMMDD-HHMMSS. */
export function formatRecordingTimestamp(date: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Preferred format first, then the remaining formats in canonical order.
 * Local playback uses this so an existing download in any format is found.
 */
export function orderedDownloadFormats(
  preferred?: DownloadFormat,
): DownloadFormat[] {
  const first = normalizeDownloadFormat(preferred);
  return [first, ...DOWNLOAD_FORMATS.filter(format => format !== first)];
}
