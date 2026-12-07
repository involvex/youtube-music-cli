import type { HistoryEntry } from "../../types/history.types.ts";
import type { RadioStationHistoryEntry } from "../../types/radio-station.types.ts";
import type {
  ListeningReport,
  PeakBucket,
  TopArtist,
  TopGenre,
} from "../../types/stats.types.ts";
import { computeStationTuneIns } from "../radio-stations/radio-station-history.service.ts";
import { weightGenresByArtists } from "./artist-genre.service.ts";
import { computeStats, computeTopArtists } from "./stats.service.ts";

const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

function computePeakMonth(entries: HistoryEntry[]): PeakBucket | null {
  if (entries.length === 0) {
    return null;
  }

  const counts = new Map<string, number>();
  for (const entry of entries) {
    const date = new Date(entry.playedAt);
    if (Number.isNaN(date.getTime())) {
      continue;
    }
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let best: PeakBucket | null = null;
  for (const [key, playCount] of counts) {
    const [year, month] = key.split("-");
    const monthIndex = Number(month) - 1;
    const label = `${MONTH_LABELS[monthIndex] ?? month} ${year}`;
    if (!best || playCount > best.playCount) {
      best = { key, label, playCount };
    }
  }

  return best;
}

function computeBusiestWeekday(entries: HistoryEntry[]): PeakBucket | null {
  if (entries.length === 0) {
    return null;
  }

  const counts = new Array<number>(7).fill(0);
  for (const entry of entries) {
    const date = new Date(entry.playedAt);
    if (Number.isNaN(date.getTime())) {
      continue;
    }
    counts[date.getUTCDay()]! += 1;
  }

  let bestDay = 0;
  for (let i = 1; i < counts.length; i++) {
    if (counts[i]! > counts[bestDay]!) {
      bestDay = i;
    }
  }

  if (counts[bestDay]! === 0) {
    return null;
  }

  return {
    key: String(bestDay),
    label: WEEKDAY_LABELS[bestDay] ?? "Unknown",
    playCount: counts[bestDay]!,
  };
}

function buildHighlight(
  topArtists: TopArtist[],
  uniqueArtists: number,
  peakMonth: PeakBucket | null,
): string | null {
  const top = topArtists[0];
  if (!top && !peakMonth) {
    return null;
  }

  const parts: string[] = [];
  if (top) {
    parts.push(`${top.name} led your listens`);
  } else if (uniqueArtists > 0) {
    parts.push(`You ranged across ${uniqueArtists} artists`);
  }

  if (peakMonth) {
    parts.push(`peak in ${peakMonth.label}`);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function filterHistoryByYear(
  entries: HistoryEntry[],
  year: number | "all",
): HistoryEntry[] {
  if (year === "all") {
    return entries;
  }

  return entries.filter(entry => {
    const date = new Date(entry.playedAt);
    return !Number.isNaN(date.getTime()) && date.getUTCFullYear() === year;
  });
}

export function filterRadioByYear(
  entries: readonly RadioStationHistoryEntry[],
  year: number | "all",
): RadioStationHistoryEntry[] {
  if (year === "all") {
    return [...entries];
  }

  return entries.filter(entry => {
    const date = new Date(entry.playedAt);
    return !Number.isNaN(date.getTime()) && date.getUTCFullYear() === year;
  });
}

export function listHistoryYears(entries: HistoryEntry[]): number[] {
  const years = new Set<number>();
  for (const entry of entries) {
    const date = new Date(entry.playedAt);
    if (!Number.isNaN(date.getTime())) {
      years.add(date.getUTCFullYear());
    }
  }
  return [...years].sort((a, b) => b - a);
}

export function buildListeningReport(options: {
  entries: HistoryEntry[];
  radioEntries?: readonly RadioStationHistoryEntry[];
  genreByArtist?: Map<string, string | null>;
}): ListeningReport {
  const { entries, radioEntries = [], genreByArtist = new Map() } = options;
  const stats = computeStats(entries);
  const artistsForGenres = computeTopArtists(entries, 20);
  const topGenres: TopGenre[] = weightGenresByArtists(
    artistsForGenres,
    genreByArtist,
    5,
  );

  const peakMonth = computePeakMonth(entries);
  const busiestWeekday = computeBusiestWeekday(entries);

  return {
    ...stats,
    topGenres,
    topRadioStations: computeStationTuneIns(radioEntries, "radio", 5),
    topLiveStreams: computeStationTuneIns(radioEntries, "live", 5),
    peakMonth,
    busiestWeekday,
    highlight: buildHighlight(stats.topArtists, stats.uniqueArtists, peakMonth),
  };
}
