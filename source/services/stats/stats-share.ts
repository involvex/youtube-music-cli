import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type {
  ListeningReport,
  ListeningStats,
  TopGenre,
  TopStationStats,
} from "../../types/stats.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";

export const STATS_SHARE_DEFAULT_PATH = path.join(
  CONFIG_DIR,
  "stats-share.txt",
);

const REPO_URL = "https://github.com/involvex/youtube-music-cli";

function formatListeningTime(minutes: number): string {
  if (minutes < 60) {
    return `~${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `~${hours}h ${mins}m` : `~${hours}h`;
}

function formatGenreLines(genres: TopGenre[]): string[] {
  if (genres.length === 0) {
    return [];
  }

  return [
    "",
    "  Top genres:",
    ...genres
      .slice(0, 5)
      .map((item, index) => `  ${index + 1}. ${item.name} (${item.playCount})`),
  ];
}

function formatStationLines(
  heading: string,
  stations: TopStationStats[],
): string[] {
  if (stations.length === 0) {
    return [];
  }

  return [
    "",
    `  ${heading}:`,
    ...stations.slice(0, 5).map((item, index) => {
      const genre = item.station.genre?.trim();
      const label = genre
        ? `${item.station.name} · ${genre}`
        : item.station.name;
      return `  ${index + 1}. ${label} (${item.tuneIns})`;
    }),
  ];
}

function asReport(stats: ListeningStats | ListeningReport): ListeningReport {
  const report = stats as ListeningReport;
  return {
    ...stats,
    topGenres: report.topGenres ?? [],
    topRadioStations: report.topRadioStations ?? [],
    topLiveStreams: report.topLiveStreams ?? [],
    peakMonth: report.peakMonth ?? null,
    busiestWeekday: report.busiestWeekday ?? null,
    highlight: report.highlight ?? null,
  };
}

export function formatStatsShareCard(
  stats: ListeningStats | ListeningReport,
): string {
  const report = asReport(stats);

  const topTracks =
    report.topTracks.length === 0
      ? "  (none yet)"
      : report.topTracks
          .slice(0, 5)
          .map((item, index) => {
            const artist =
              item.track.artists?.map(a => a.name).join(", ") || "Unknown";
            return `  ${index + 1}. ${item.track.title} — ${artist} (${item.playCount})`;
          })
          .join("\n");

  const topArtists =
    report.topArtists.length === 0
      ? "  (none yet)"
      : report.topArtists
          .slice(0, 5)
          .map(
            (item, index) => `  ${index + 1}. ${item.name} (${item.playCount})`,
          )
          .join("\n");

  return [
    "My youtube-music-cli statistics:",
    "",
    `  Total plays: ${report.totalPlays.toLocaleString()}`,
    `  Listening time: ${formatListeningTime(report.totalListeningMinutes)}`,
    `  Unique tracks: ${report.uniqueTracks} · Unique artists: ${report.uniqueArtists}`,
    `  Current streak: ${report.currentStreak}d · Longest: ${report.longestStreak}d`,
    "",
    "  Top tracks:",
    topTracks,
    "",
    "  Top artists:",
    topArtists,
    ...formatGenreLines(report.topGenres),
    ...formatStationLines("Radio channels", report.topRadioStations),
    ...formatStationLines("Live streams", report.topLiveStreams),
    "",
    `Get your stats with youtube-music-cli — ${REPO_URL}`,
  ].join("\n");
}

function spawnClipboardWriter(
  command: string,
  args: string[],
  text: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "ignore", "ignore"],
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited ${code}`));
    });
    child.stdin.end(text, "utf8");
  });
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replaceAll("'", "''");
}

function runPowerShellSta(script: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-STA", "-NonInteractive", "-Command", script],
      {
        stdio: ["ignore", "ignore", "ignore"],
        windowsHide: true,
      },
    );
    child.on("error", reject);
    child.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(`powershell exited ${code}`));
    });
  });
}

async function copyTextToWindowsClipboard(text: string): Promise<void> {
  const tempPath = path.join(
    tmpdir(),
    `ymc-clipboard-${process.pid}-${Date.now()}.txt`,
  );
  await writeFile(tempPath, text, "utf8");
  try {
    const literal = escapePowerShellSingleQuoted(tempPath);
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$text = [System.IO.File]::ReadAllText('${literal}', [System.Text.UTF8Encoding]::new($false))`,
      "Set-Clipboard -Value $text",
    ].join("; ");
    await runPowerShellSta(script);
  } finally {
    try {
      await unlink(tempPath);
    } catch {
      // ignore cleanup
    }
  }
}

async function readTextFromWindowsClipboard(): Promise<string> {
  const tempPath = path.join(
    tmpdir(),
    `ymc-clipboard-read-${process.pid}-${Date.now()}.txt`,
  );
  const literal = escapePowerShellSingleQuoted(tempPath);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$text = Get-Clipboard -Raw",
    `if ($null -eq $text) { $text = '' }`,
    `[System.IO.File]::WriteAllText('${literal}', $text, [System.Text.UTF8Encoding]::new($false))`,
  ].join("; ");

  try {
    await runPowerShellSta(script);
    return await readFile(tempPath, "utf8");
  } finally {
    try {
      await unlink(tempPath);
    } catch {
      // ignore cleanup
    }
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const platform = process.platform;
  try {
    if (platform === "win32") {
      await copyTextToWindowsClipboard(text);
      return true;
    }

    if (platform === "darwin") {
      await spawnClipboardWriter("pbcopy", [], text);
      return true;
    }

    const linuxTools = ["wl-copy", "xclip"] as const;
    for (const tool of linuxTools) {
      try {
        const args = tool === "xclip" ? ["-selection", "clipboard"] : [];
        await spawnClipboardWriter(tool, args, text);
        return true;
      } catch {
        continue;
      }
    }

    return false;
  } catch {
    return false;
  }
}

export async function readTextFromClipboard(): Promise<string | null> {
  const platform = process.platform;
  try {
    if (platform === "win32") {
      return await readTextFromWindowsClipboard();
    }

    if (platform === "darwin") {
      return await new Promise<string>((resolve, reject) => {
        const child = spawn("pbpaste", [], {
          stdio: ["ignore", "pipe", "ignore"],
        });
        const chunks: Buffer[] = [];
        child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
        child.on("error", reject);
        child.on("close", code => {
          if (code !== 0) {
            reject(new Error(`pbpaste exited ${code}`));
            return;
          }
          resolve(Buffer.concat(chunks).toString("utf8"));
        });
      });
    }

    return null;
  } catch {
    return null;
  }
}

export async function writeStatsShareFile(
  card: string,
  filePath: string = STATS_SHARE_DEFAULT_PATH,
): Promise<string> {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
  await writeFile(resolved, `${card}\n`, "utf8");
  return resolved;
}
