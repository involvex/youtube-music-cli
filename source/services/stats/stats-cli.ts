import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { loadHistory } from "../history/history.service.ts";
import { getRadioStationHistoryEntries } from "../radio-stations/radio-station-history.service.ts";
import {
  ensureArtistGenres,
  getArtistGenreMap,
  normalizeArtistName,
} from "./artist-genre.service.ts";
import { buildListeningReport } from "./listening-report.ts";
import {
  buildRecapDecks,
  RECAP_DEFAULT_PATH,
  renderRecapHtml,
  writeRecapHtmlFile,
} from "./recap-html.ts";
import {
  copyTextToClipboard,
  formatStatsShareCard,
  STATS_SHARE_DEFAULT_PATH,
  writeStatsShareFile,
} from "./stats-share.ts";
import { computeTopArtists } from "./stats.service.ts";

const execFileAsync = promisify(execFile);

export type StatsCliOptions = {
  share?: boolean;
  exportPath?: string | boolean;
  recap?: boolean;
  year?: number | "all";
  openRecap?: boolean;
};

async function resolveGenreMap(
  artistNames: string[],
  refresh: boolean,
): Promise<Map<string, string | null>> {
  if (refresh && artistNames.length > 0) {
    const cached = await getArtistGenreMap();
    const missing = artistNames.filter(
      name => name !== "Unknown" && !cached.has(normalizeArtistName(name)),
    );
    if (missing.length > 0) {
      console.error(
        `Looking up genres for ${missing.length} artist${missing.length === 1 ? "" : "s"}…`,
      );
    }
    return ensureArtistGenres(artistNames);
  }
  return getArtistGenreMap();
}

export async function openPathInBrowser(filePath: string): Promise<void> {
  const platform = process.platform;
  if (platform === "win32") {
    await execFileAsync("cmd", ["/c", "start", "", filePath], {
      windowsHide: true,
    });
    return;
  }
  if (platform === "darwin") {
    await execFileAsync("open", [filePath]);
    return;
  }
  await execFileAsync("xdg-open", [filePath]);
}

export async function runStatsCommand(options: StatsCliOptions): Promise<void> {
  const entries = await loadHistory();
  const radioEntries = getRadioStationHistoryEntries();
  const topArtists = computeTopArtists(entries, 20);
  const shouldRefreshGenres = Boolean(
    options.share || options.recap || options.exportPath !== undefined,
  );
  const genreByArtist = await resolveGenreMap(
    topArtists.map(artist => artist.name),
    shouldRefreshGenres,
  );

  const report = buildListeningReport({
    entries,
    radioEntries,
    genreByArtist,
  });
  const card = formatStatsShareCard(report);
  console.log(card);

  if (options.share) {
    const copied = await copyTextToClipboard(card);
    console.log(
      copied
        ? "\n(Copied share card to clipboard)"
        : "\n(Clipboard unavailable — use --export to write a file)",
    );
  }

  if (options.exportPath !== undefined) {
    const outPath =
      typeof options.exportPath === "string" && options.exportPath.length > 0
        ? options.exportPath
        : STATS_SHARE_DEFAULT_PATH;
    const written = await writeStatsShareFile(card, outPath);
    console.log(`\nExported share card to ${written}`);
  }

  if (options.recap) {
    const decks = buildRecapDecks({
      entries,
      radioEntries,
      genreByArtist,
    });
    const initialDeckId =
      options.year === "all"
        ? "all"
        : typeof options.year === "number"
          ? String(options.year)
          : undefined;
    const html = renderRecapHtml({ decks, initialDeckId });
    const written = await writeRecapHtmlFile(html, RECAP_DEFAULT_PATH);
    console.log(`\nWrote recap to ${written}`);

    if (options.openRecap !== false) {
      try {
        await openPathInBrowser(written);
        console.log("(Opened recap in your browser)");
      } catch (error) {
        console.log(
          `(Could not open browser: ${error instanceof Error ? error.message : String(error)})`,
        );
      }

      if (!options.share) {
        const copied = await copyTextToClipboard(card);
        console.log(
          copied
            ? "(Copied share card to clipboard)"
            : "(Clipboard unavailable — share card printed above)",
        );
      }
    }
  }
}
