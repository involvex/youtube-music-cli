#!/usr/bin/env node
import { render } from "ink";
import meow from "meow";

import App from "./app.tsx";
import {
  generateCompletion,
  type ShellType,
} from "./services/completions/completions.service.ts";
import { getAutoUpdateService } from "./services/config/auto-update.service.ts";
import { runConfigDoctor } from "./services/config/config-doctor.ts";
import { getConfigService } from "./services/config/config.service.ts";
import { getImportService } from "./services/import/import.service.ts";
import { logger } from "./services/logger/logger.service.ts";
import {
  openLogs,
  setLogPath,
  showLogPath,
  showLogs,
} from "./services/logs/logs-handler.ts";
import { ensurePlaybackDependencies } from "./services/player/dependency-check.service.ts";
import { waitForDirectPlaybackEnd } from "./services/player/direct-playback.ts";
import { getPlayerService } from "./services/player/player.service.ts";
import { getPluginInstallerService } from "./services/plugin/plugin-installer.service.ts";
import { getPluginRegistryService } from "./services/plugin/plugin-registry.service.ts";
import { getPluginUpdaterService } from "./services/plugin/plugin-updater.service.ts";
import { getLiveRecordingService } from "./services/recording/live-recording.service.ts";
import {
  findPlaylistById,
  findPlaylistsByName,
  resolveSyncPlaylistArg,
} from "./services/sync/sync.service.ts";
import { getVersionCheckService } from "./services/version-check/version-check.service.ts";
import {
  DEFAULT_WEB_HOST,
  DEFAULT_WEB_PORT,
} from "./services/web/web-config-policy.ts";
import { getWebServerManager } from "./services/web/web-server-manager.ts";
import { getMusicService } from "./services/youtube-music/api.ts";
import { getYtDlpStreamUrl } from "./services/youtube-music/ytdlp-stream-url.ts";
import type { Flags } from "./types/cli.types.ts";
import type { Track } from "./types/youtube-music.types.ts";
import { APP_VERSION } from "./utils/constants.ts";
import { formatBytes } from "./utils/format.ts";
import { resolveTrackPlayUrl } from "./utils/local-track.ts";

// Global error handlers to prevent crashes from unhandled rejections/exceptions
// eslint-disable-next-line @typescript-eslint/no-explicit-any
process.on("unhandledRejection", (reason: any, _promise: any) => {
  logger.error("UnhandledRejection", "Unhandled promise rejection", {
    reason: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
process.on("uncaughtException", (err: any) => {
  logger.error("UncaughtException", "Uncaught exception", {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  // Don't exit; just log to keep CLI alive
});

const isStandalone =
  (process as unknown as { isStandaloneExecutable?: boolean })
    .isStandaloneExecutable ||
  (globalThis as unknown as { Bun?: { isStandalone: boolean } }).Bun
    ?.isStandalone;
const argv = isStandalone ? process.argv.slice(1) : process.argv.slice(2);

const cli = meow(
  `
	youtube-music-cli@${APP_VERSION}

	🎵 Usage
	  $ youtube-music-cli
	  $ youtube-music-cli play <track-id|youtube-url>
	  $ youtube-music-cli play --stdin            Play video IDs/URLs from stdin (one per line)
	  $ youtube-music-cli search <query>
	  $ youtube-music-cli playlist <playlist-id|--name>
	  $ youtube-music-cli playlist list
	  $ youtube-music-cli sync <playlist-id|ytm-url|list-index>
	  $ youtube-music-cli download <track-id|youtube-url|playlist-id>
	  $ youtube-music-cli download --stdin        Download targets from stdin (one per line)
	  $ youtube-music-cli record <stream-id|url>  Record a live stream via yt-dlp
	  $ youtube-music-cli suggestions
	  $ youtube-music-cli radio <track-id>
	  $ youtube-music-cli discover
	  $ youtube-music-cli pause
	  $ youtube-music-cli resume
	  $ youtube-music-cli skip
	  $ youtube-music-cli back

	🔌 Plugin Commands
	  $ youtube-music-cli plugins list
	  $ youtube-music-cli plugins install <name|url>
	  $ youtube-music-cli plugins remove <name>
	  $ youtube-music-cli plugins update <name>
	  $ youtube-music-cli plugins enable <name>
	  $ youtube-music-cli plugins disable <name>

	📥 Import Commands
	  $ youtube-music-cli import spotify <url-or-id>
	  $ youtube-music-cli import youtube <url-or-id>

	📋 Playlist Commands
	  $ youtube-music-cli playlist list               List local playlists (id + name)
	  $ youtube-music-cli playlist <playlist-id>      Play a local or remote playlist
	  $ youtube-music-cli playlist --name "<name>"    Play a local playlist by exact name

	📥 Sync Commands
	  $ youtube-music-cli sync <playlist-id|ytm-url>    Pull a YTM playlist into local config
	  $ youtube-music-cli sync <list-index>             Re-pull by number from sync list
	  $ youtube-music-cli sync push <playlist-id>     Push local membership edits back to YTM
	  $ youtube-music-cli sync search <query>         Search YTM playlists to sync
	  $ youtube-music-cli sync list                   List locally synced playlists

	⬇️  Download Commands
	  $ youtube-music-cli download <track-id|youtube-url>  Download a track (format from Settings: mp3/m4a/flac/ogg)
	  $ youtube-music-cli download <playlist-id>           Download a saved local playlist
	  $ youtube-music-cli download --stdin                 Download targets from stdin (one per line)

	⏺️  Record Commands
	  $ youtube-music-cli record list                      List built-in live streams
	  $ youtube-music-cli record <stream-id|url>           Record until Ctrl+C (stop + save)
	  $ youtube-music-cli record <id|url> --duration 60    Record ~60s, then stop + save
	  $ youtube-music-cli record <id|url> --output-dir <path>  Override recordings folder

	📋 Logs Commands
	  $ youtube-music-cli logs                    Show recent debug logs
	  $ youtube-music-cli logs --open             Open log file in default editor
	  $ youtube-music-cli logs --get-path         Print log file path
	  $ youtube-music-cli logs --set-path <path>  Set custom log file path

	🚀 Update Commands
	  $ youtube-music-cli update                  Check for updates and auto-update
	  $ youtube-music-cli update <version>        Update to a specific version
	  $ youtube-music-cli update --check          Check for updates without installing
	  $ youtube-music-cli update --dry-run        Simulate update installation

	📊 Stats Commands
	  $ youtube-music-cli stats                   Print listening statistics
	  $ youtube-music-cli stats --share           Print + copy share card
	  $ youtube-music-cli stats --export [path]   Write share card to file
	  $ youtube-music-cli stats --recap           Write + open HTML recap
	  $ youtube-music-cli recap                   Same as stats --recap
	  $ youtube-music-cli recap --year 2025       Open on a calendar year
	  $ youtube-music-cli recap --all --no-open   All-time deck, write only

	📋 Queue Commands
	  $ youtube-music-cli queue export [format] [path]   Export persisted queue (json|m3u8|both)
	  $ youtube-music-cli queue import <json|m3u8>       Import a queue into player-state.json
	  $ youtube-music-cli queue snapshot save <name>     Save the current queue as a named snapshot
	  $ youtube-music-cli queue snapshot list            List named queue snapshots
	  $ youtube-music-cli queue snapshot load <name>     Load a named queue snapshot

	🎯 Smart Playlist Commands
	  $ youtube-music-cli smart-playlist list              List smart playlist definitions
	  $ youtube-music-cli smart-playlist refresh [id]      Refresh one (or --all)
	  $ youtube-music-cli smart-playlist refresh --all     Refresh all smart playlists

	🔧 Config Commands
	  $ youtube-music-cli config doctor           Check config for issues
	  $ youtube-music-cli config doctor --fix     Auto-fix config issues
	  $ youtube-music-cli config backup           Create backup of config and data
	  $ youtube-music-cli config backup --backup-list    List available backups
	  $ youtube-music-cli config backup --backup-restore <name>  Restore from backup
	  $ youtube-music-cli config backup --backup-clean [--backup-keep=N]  Remove old backups
	  $ youtube-music-cli config backup --backup-compress  Create compressed archive

	🔐 Auth Commands
	  $ youtube-music-cli login                Sign in to YouTube Music (OAuth2 device flow)
	  $ youtube-music-cli login --cookies-file <file>  Sign in using cookies from a Netscape cookies.txt file
	  $ youtube-music-cli login --cookies-from-browser <browser>  Sign in using cookies from a browser (chrome, firefox, edge, brave)
	  $ youtube-music-cli logout               Sign out and remove credentials
	  $ youtube-music-cli whoami               Show current account status

	⚙️  Options
	  --theme, -t          Theme to use (dark, light, midnight, matrix, etc.)
	  --volume, -v         Initial volume (0-100)
	  --shuffle, -s        Enable shuffle mode
	  --repeat, -r         Repeat mode (off, all, one)
	  --continue, -c       Resume last played track/playlist
	  --headless           Run without TUI (just play)
	  --win32              Windows immersive TUI mode with visualizer
	  --web                Enable web UI server
	  --host               Web server host (default: 0.0.0.0)
	  --port               Web server port (default: 3000)
	  --web-only           Run web server without CLI UI
	  --web-auth           Authentication token for web server
	--name               Custom name for imported playlist
	  --on-conflict        Sync push conflict strategy: abort (default), remote, local
	  --verbose, -V        Enable verbose logging output
	  --stdin              Read play/download targets from stdin
	  --help, -h           Show this help

	🐚 Shell Completions
	  $ youtube-music-cli completions bash
	  $ youtube-music-cli completions zsh
	  $ youtube-music-cli completions powershell
	  $ youtube-music-cli completions fish

	💡 Examples
	  $ youtube-music-cli
	  $ youtube-music-cli play dQw4w9WgXcQ
	  $ youtube-music-cli search "Rick Astley"
	  $ youtube-music-cli play dQw4w9WgXcQ --headless
	  $ youtube-music-cli plugins install adblock
	  $ youtube-music-cli import spotify "https://open.spotify.com/playlist/..."
	  $ youtube-music-cli download dQw4w9WgXcQ
	  $ youtube-music-cli download --stdin < tracks.txt
	  $ youtube-music-cli record soma-groove --duration 300
	  $ youtube-music-cli --web --port 3000
	  $ youtube-music-cli completions powershell | Out-String | Invoke-Expression
`,
  {
    importMeta: import.meta,
    argv,
    flags: {
      theme: {
        type: "string",
        shortFlag: "t",
      },
      volume: {
        type: "number",
        shortFlag: "v",
      },
      shuffle: {
        type: "boolean",
        shortFlag: "s",
        default: false,
      },
      continue: {
        type: "boolean",
        shortFlag: "c",
        default: false,
      },
      repeat: {
        type: "string",
        shortFlag: "r",
      },
      headless: {
        type: "boolean",
        default: false,
      },
      web: {
        type: "boolean",
        default: false,
      },
      host: {
        type: "string",
      },
      port: {
        type: "number",
      },
      webOnly: {
        type: "boolean",
        default: false,
      },
      webAuth: {
        type: "string",
      },
      name: {
        type: "string",
      },
      onConflict: {
        type: "string",
      },
      win32: {
        type: "boolean",
        default: false,
      },
      help: {
        type: "boolean",
        shortFlag: "h",
        default: false,
      },
      stdin: {
        type: "boolean",
        default: false,
      },
      // Record command flags
      duration: {
        type: "number",
      },
      outputDir: {
        type: "string",
      },
      // Logs command flags
      open: {
        type: "boolean",
        default: false,
      },
      getPath: {
        type: "boolean",
        default: false,
      },
      setPath: {
        type: "string",
      },
      // Config doctor flags
      fix: {
        type: "boolean",
        default: false,
      },
      // Verbose logging flag
      dryRun: {
        type: "boolean",
      },
      check: {
        type: "boolean",
      },
      // Stats command flags
      share: {
        type: "boolean",
        default: false,
      },
      export: {
        type: "string",
      },
      recap: {
        type: "boolean",
        default: false,
      },
      year: {
        type: "number",
      },
      all: {
        type: "boolean",
        default: false,
      },
      noOpen: {
        type: "boolean",
        default: false,
      },
      // Config backup flags
      backupCompress: {
        type: "boolean",
        default: false,
      },
      backupList: {
        type: "boolean",
        default: false,
      },
      backupRestore: {
        type: "string",
      },
      backupClean: {
        type: "boolean",
        default: false,
      },
      backupKeep: {
        type: "number",
      },
      backupDryRun: {
        type: "boolean",
        default: false,
      },
      backupIncludeLogs: {
        type: "boolean",
        default: false,
      },
      backupForce: {
        type: "boolean",
        default: false,
      },
      // Auth command flags
      cookiesFile: {
        type: "string",
      },
      cookiesFromBrowser: {
        type: "string",
      },
    },
    autoVersion: true,
    autoHelp: false,
  },
);

if (cli.flags.help) {
  cli.showHelp(0);
}

// Enable verbose mode if --verbose flag is passed
if (cli.flags.verbose) {
  logger.setVerbose(true);
}

// Handle plugin commands
const command = cli.input[0];
const args = cli.input.slice(1);

// Handle logs command
if (command === "logs") {
  if (cli.flags.open) {
    openLogs();
  } else if (cli.flags.getPath) {
    showLogPath();
  } else if (cli.flags.setPath) {
    setLogPath(cli.flags.setPath as string);
  } else {
    showLogs();
  }
}

// Handle stats / recap commands
if (command === "stats" || command === "recap") {
  const { runStatsCommand } = await import("./services/stats/stats-cli.ts");

  const exportFlag = cli.flags.export as string | undefined;
  const wantsExport =
    exportFlag !== undefined || process.argv.includes("--export");
  const yearFlag = cli.flags.year as number | undefined;
  const wantsRecap = command === "recap" || Boolean(cli.flags.recap);

  await runStatsCommand({
    share: Boolean(cli.flags.share),
    exportPath: wantsExport ? (exportFlag ?? true) : undefined,
    recap: wantsRecap,
    year: cli.flags.all ? "all" : yearFlag,
    openRecap: !cli.flags.noOpen,
  });

  process.exit(0);
}

// Handle queue export / import / snapshot commands
if (command === "queue") {
  const subcommand = args[0];
  if (
    subcommand !== "export" &&
    subcommand !== "import" &&
    subcommand !== "snapshot"
  ) {
    console.log(`youtube-music-cli queue

Usage:
  ymc queue export [json|m3u8|both] [output-path]
  ymc queue import <json|m3u8>
  ymc queue snapshot save <name>
  ymc queue snapshot list
  ymc queue snapshot load <name>

Reads ~/.youtube-music-cli/player-state.json. Import and snapshot load replace
the persisted queue so the next TUI or --continue launch picks it up.
`);
    process.exit(subcommand ? 1 : 0);
  }

  if (subcommand === "import" || subcommand === "snapshot") {
    await (async () => {
      const { loadPlayerState } =
        await import("./services/player-state/player-state.service.ts");
      const { collectQueueTracksFromState } =
        await import("./utils/queue-from-state.ts");
      const { parseQueueFile } = await import("./utils/queue-import.ts");
      const {
        listQueueSnapshots,
        loadQueueSnapshot,
        replacePersistedQueue,
        saveQueueSnapshot,
      } = await import("./services/queue/queue-snapshot.service.ts");
      const { readFile } = await import("node:fs/promises");
      const { getConfigService } =
        await import("./services/config/config.service.ts");

      const flushAndExit = async (code: number): Promise<never> => {
        await getConfigService().flush();
        process.exit(code);
      };

      if (subcommand === "import") {
        const filePath = args[1];
        if (!filePath) {
          console.error("Usage: ymc queue import <json|m3u8>");
          await flushAndExit(1);
          return;
        }
        let raw = "";
        try {
          raw = await readFile(filePath, "utf8");
        } catch {
          console.error(`Could not read ${filePath}`);
          await flushAndExit(1);
          return;
        }
        const tracks = parseQueueFile(filePath, raw);
        if (tracks.length === 0) {
          console.error("No tracks found in import file.");
          await flushAndExit(1);
          return;
        }
        await replacePersistedQueue(tracks);
        console.log(`Imported ${tracks.length} tracks into the queue.`);
        await flushAndExit(0);
        return;
      }

      const snapshotAction = args[1];
      if (snapshotAction === "list") {
        const snapshots = await listQueueSnapshots();
        if (snapshots.length === 0) {
          console.log("No queue snapshots saved.");
          await flushAndExit(0);
          return;
        }
        for (const snapshot of snapshots) {
          console.log(
            `${snapshot.name} (${snapshot.tracks.length} tracks, ${snapshot.savedAt})`,
          );
        }
        await flushAndExit(0);
        return;
      }

      if (snapshotAction === "save") {
        const name = args.slice(2).join(" ").trim();
        if (!name) {
          console.error("Usage: ymc queue snapshot save <name>");
          await flushAndExit(1);
          return;
        }
        const state = await loadPlayerState();
        const tracks = state ? collectQueueTracksFromState(state) : [];
        try {
          const snapshot = await saveQueueSnapshot(name, tracks);
          console.log(
            `Saved snapshot "${snapshot.name}" (${snapshot.tracks.length} tracks).`,
          );
          await flushAndExit(0);
          return;
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          await flushAndExit(1);
          return;
        }
      }

      if (snapshotAction === "load") {
        const name = args.slice(2).join(" ").trim();
        if (!name) {
          console.error("Usage: ymc queue snapshot load <name>");
          await flushAndExit(1);
          return;
        }
        const snapshot = await loadQueueSnapshot(name);
        if (!snapshot) {
          console.error(`Snapshot "${name}" was not found.`);
          await flushAndExit(1);
          return;
        }
        await replacePersistedQueue(snapshot.tracks);
        console.log(
          `Loaded snapshot "${snapshot.name}" (${snapshot.tracks.length} tracks).`,
        );
        await flushAndExit(0);
        return;
      }

      console.error("Usage: ymc queue snapshot save|list|load [name]");
      await flushAndExit(1);
    })();
  }

  const { loadPlayerState } =
    await import("./services/player-state/player-state.service.ts");
  const { buildQueuePlaylistFromState } =
    await import("./utils/queue-from-state.ts");
  const { getExportService } =
    await import("./services/export/export.service.ts");
  const { writeFile, mkdir } = await import("node:fs/promises");
  const { dirname } = await import("node:path");

  const parseQueueExportFormat = (
    value: string,
  ): "json" | "m3u8" | "both" | null => {
    if (value === "json" || value === "m3u8" || value === "both") {
      return value;
    }
    return null;
  };

  let format: "json" | "m3u8" | "both" = "both";
  let outputPath: string | undefined;
  const formatFromArg = args[1] ? parseQueueExportFormat(args[1]) : null;
  if (formatFromArg) {
    format = formatFromArg;
    outputPath = args[2];
  } else if (args[1]) {
    outputPath = args[1];
    if (outputPath.endsWith(".json")) {
      format = "json";
    } else if (outputPath.endsWith(".m3u8")) {
      format = "m3u8";
    }
  }

  const state = await loadPlayerState();
  if (!state) {
    console.error("No saved player state found.");
    process.exit(1);
  }

  const playlist = buildQueuePlaylistFromState(state);
  if (!playlist) {
    console.error("Saved player state has no queue to export.");
    process.exit(1);
  }

  if (outputPath && (format === "json" || format === "m3u8")) {
    const exportService = getExportService();
    const content =
      format === "json"
        ? JSON.stringify(playlist, null, 2)
        : exportService.generateM3U8ForPlaylist(playlist);
    await mkdir(dirname(outputPath), { recursive: true }).catch(() => {});
    await writeFile(outputPath, content, "utf8");
    console.log(`Exported ${playlist.tracks.length} tracks to ${outputPath}`);
    process.exit(0);
  }

  const exportService = getExportService();
  const result = await exportService.exportPlaylist(playlist, {
    format,
    outputDir: outputPath,
  });
  if (!result.success) {
    console.error(result.error ?? "Queue export failed.");
    process.exit(1);
  }
  for (const file of result.files) {
    console.log(`Exported ${playlist.tracks.length} tracks to ${file}`);
  }
  process.exit(0);
}

// Handle smart-playlist command
if (command === "smart-playlist") {
  const { listDefinitions, refreshAll, refreshOne } =
    await import("./services/smart-playlist/smart-playlist.service.ts");

  const subcommand = args[0];
  if (!subcommand || subcommand === "help") {
    console.log(`youtube-music-cli smart-playlist

Usage:
  ymc smart-playlist list                 List smart playlist definitions
  ymc smart-playlist refresh [id]         Refresh one smart playlist
  ymc smart-playlist refresh --all        Refresh all smart playlists

Built-in ids:
  top_tracks_7d, top_tracks_all, rediscover, top_artist_deep_dive
`);
    process.exit(0);
  }

  if (subcommand === "list") {
    const definitions = await listDefinitions();
    if (definitions.length === 0) {
      console.log("No smart playlists found.");
      process.exit(0);
    }
    console.log("Smart playlists:\n");
    for (const definition of definitions) {
      const generated = definition.lastGeneratedAt
        ? definition.lastGeneratedAt
        : "(never)";
      console.log(
        `  ${definition.id.padEnd(24)} ${definition.name}  last: ${generated}`,
      );
    }
    process.exit(0);
  }

  if (subcommand === "refresh") {
    const wantsAll = args.includes("--all");
    const targetId = args.find(arg => arg !== "--all");

    if (wantsAll) {
      const results = await refreshAll();
      for (const result of results) {
        console.log(
          `✓ ${result.definition.name}: ${result.trackCount} tracks (${result.playlistId})`,
        );
      }
      process.exit(0);
    }

    if (!targetId) {
      console.error(
        "Specify a smart playlist id or pass --all.\n" +
          "Example: ymc smart-playlist refresh top_tracks_7d",
      );
      process.exit(1);
    }

    try {
      const result = await refreshOne(targetId);
      console.log(
        `✓ ${result.definition.name}: ${result.trackCount} tracks (${result.playlistId})`,
      );
      process.exit(0);
    } catch (error) {
      console.error(
        `✗ ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exit(1);
    }
  }

  console.error(`Unknown smart-playlist subcommand: ${subcommand}`);
  process.exit(1);
}

// Handle record command (headless — records a live stream via yt-dlp)
if (command === "record") {
  const targetInput = args.join(" ").trim();
  if (!targetInput || targetInput === "help") {
    console.log(`youtube-music-cli record

Usage:
  ymc record list                            List built-in live stream ids
  ymc record <stream-id|url>                 Record until Ctrl+C (stop + save)
  ymc record <id|url> --duration <seconds>   Record approx. N seconds, then stop + save
  ymc record <id|url> --output-dir <path>    Override the recordings folder
  ymc record <id|url> --name "<name>"        Override the file name stem

Targets:
  - Built-in live stream id (see: ymc record list)
  - Any http(s) stream URL (radio, HLS, direct media file)
  - YouTube live/watch URL or bare video id

Notes:
  - Press Ctrl+C once to stop and finalize the file; twice to discard it
  - Files land in recordingDirectory (default: ~/.youtube-music-cli/recordings)
    as "{name} [{tag}] {timestamp}.{ext}" — track downloads are untouched
  - Cookies for yt-dlp come from Settings (Cookies File / From Browser)

Examples:
  ymc record lofi-girl
  ymc record soma-groove --duration 300
  ymc record "https://www.youtube.com/@LofiGirl/live"
`);
    process.exit(0);
  }

  if (targetInput === "list") {
    const { getLiveStreams } =
      await import("./services/live-streams/live-streams.service.ts");
    console.log("Built-in live streams:\n");
    for (const entry of getLiveStreams()) {
      console.log(`  ${entry.id.padEnd(16)} ${entry.name} — ${entry.url}`);
    }
    process.exit(0);
  }

  const durationFlag = cli.flags.duration as number | undefined;
  const outputDirFlag = (cli.flags.outputDir as string | undefined)?.trim();
  const nameFlag = (cli.flags.name as string | undefined)?.trim();
  if (
    durationFlag !== undefined &&
    (!Number.isFinite(durationFlag) || durationFlag <= 0)
  ) {
    console.error(
      `--duration must be a positive number of seconds (got: ${durationFlag}).`,
    );
    process.exit(1);
  }

  const recordingService = getLiveRecordingService();
  try {
    const session = await recordingService.start(targetInput, {
      directory: outputDirFlag || undefined,
      durationSeconds: durationFlag,
      name: nameFlag || undefined,
    });
    console.log(`⏺ Recording "${session.name}"`);
    console.log(`  URL: ${session.url}`);
    console.log(`  Folder: ${session.outputDirectory}`);
    console.log(
      durationFlag
        ? `  Stops automatically after ~${durationFlag}s. Ctrl+C stops sooner (file is saved).`
        : "  Press Ctrl+C to stop and save (again to discard).",
    );

    let stopRequested = false;
    const onStopSignal = (): void => {
      if (!stopRequested) {
        stopRequested = true;
        console.log("\nStopping recording (finalizing file)...");
        void recordingService.stop();
      } else {
        console.log("\nCancelling recording (discarding partial file)...");
        void recordingService.cancel().then(() => process.exit(130));
      }
    };
    process.on("SIGINT", onStopSignal);
    process.on("SIGTERM", onStopSignal);

    let result;
    try {
      result = await session.done;
    } finally {
      process.off("SIGINT", onStopSignal);
      process.off("SIGTERM", onStopSignal);
    }

    if (result.status === "cancelled") {
      console.log("Recording cancelled; partial file discarded.");
      process.exit(130);
    }
    if (result.status === "error") {
      console.error(`\n✗ Recording failed: ${result.error ?? "unknown error"}`);
      if (result.filePath) {
        console.log(`  Partial capture kept: ${result.filePath}`);
      }
      process.exit(1);
    }
    console.log(
      `\n✓ Recording saved: ${result.filePath ?? result.outputPath}` +
        ` (${formatBytes(result.bytes)}, ${result.durationSeconds}s)`,
    );
    process.exit(0);
  } catch (error) {
    console.error(
      `\n✗ Recording failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

// Handle download command (headless — never boots the TUI)
if (command === "download") {
  const fromStdin = Boolean(cli.flags.stdin) || args[0] === "--stdin";
  const targetInput = fromStdin ? "" : args.join(" ").trim();
  if ((!fromStdin && !targetInput) || targetInput === "help") {
    console.log(`youtube-music-cli download

Usage:
  ymc download <track-id|youtube-url>   Download a single track
  ymc download <playlist-id>            Download a saved local playlist
  ymc download --stdin                  Download targets from stdin (one per line)

Notes:
  - Requires Downloads enabled and a download directory in Settings
  - Output format comes from Settings (downloadFormat: mp3, m4a, flac, ogg; default mp3)
  - FLAC is a lossless container for the YouTube Music stream as delivered —
    it avoids further lossy encoding but cannot add quality the source lacks
  - Interrupted yt-dlp downloads resume on the next run (--continue)
  - Stream URL / mpv fallbacks restart from scratch
  - Stdin lines may be video ids, YouTube URLs, or saved playlist ids
  - Blank lines and # comments on stdin are ignored

Examples:
  ymc download dQw4w9WgXcQ
  ymc download "https://music.youtube.com/watch?v=dQw4w9WgXcQ"
  ymc download VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP
  ymc download --stdin < tracks.txt
`);
    process.exit(0);
  }

  try {
    const { getDownloadService } =
      await import("./services/download/download.service.ts");
    const { formatDownloadProgress, formatDownloadSummary } =
      await import("./utils/download-progress.ts");
    const downloadService = getDownloadService();
    const config = downloadService.getConfig();

    if (!config.enabled) {
      console.error(
        "Downloads are disabled. Enable Download Feature in Settings, then retry.",
      );
      process.exit(1);
    }

    if (!config.directory) {
      console.error(
        "No download directory configured. Set Download Directory in Settings.",
      );
      process.exit(1);
    }

    const inputs: string[] = [];
    if (fromStdin) {
      const { parseDownloadTargetsFromText } =
        await import("./utils/parse-download-targets.ts");
      const stdinText = await readStdinText();
      inputs.push(...parseDownloadTargetsFromText(stdinText));
      if (inputs.length === 0) {
        console.error("No download targets found on stdin.");
        process.exit(1);
      }
    } else {
      inputs.push(targetInput);
    }

    const tracks: Track[] = [];
    const seenVideoIds = new Set<string>();
    const names: string[] = [];

    for (const input of inputs) {
      console.log(`Resolving "${input}"...`);
      const target = await downloadService.resolveDownloadInput(input);
      names.push(target.name);
      for (const track of target.tracks) {
        if (!track.videoId || seenVideoIds.has(track.videoId)) {
          continue;
        }
        seenVideoIds.add(track.videoId);
        tracks.push(track);
      }
    }

    if (tracks.length === 0) {
      console.error(
        fromStdin
          ? "No tracks found on stdin."
          : `No tracks found for "${names[0] ?? targetInput}".`,
      );
      process.exit(1);
    }

    const batchName =
      names.length === 1
        ? (names[0] ?? "download")
        : `${names.length} stdin targets`;
    console.log(
      `Downloading ${tracks.length} track(s) from "${batchName}" to ${config.directory} (${config.format})...`,
    );
    console.log(
      "Press Ctrl+C to cancel (partial yt-dlp files are kept for resume).",
    );

    const onSigint = (): void => {
      downloadService.cancel();
      console.log("\nCancelling download...");
    };
    process.on("SIGINT", onSigint);

    try {
      const summary = await downloadService.downloadTracks(tracks, {
        onProgress: info => {
          console.log(`  ${formatDownloadProgress(info)}`);
        },
      });
      console.log(`\n✓ ${formatDownloadSummary(summary)}`);
      process.exit(summary.failed > 0 && summary.downloaded === 0 ? 1 : 0);
    } finally {
      process.off("SIGINT", onSigint);
    }
  } catch (error) {
    console.error(
      `\n✗ Download failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

// Handle config doctor command
if (command === "config" && args[0] === "doctor") {
  runConfigDoctor(cli.flags.fix);
}

// Handle config backup command
if (command === "config" && args[0] === "backup") {
  const { getBackupService } =
    await import("./services/config/backup.service.ts");
  const backupService = getBackupService();

  const flags = cli.flags as Flags;

  if (flags.backupList) {
    const backups = await backupService.listBackups();
    if (backups.length === 0) {
      console.log("No backups found.");
    } else {
      console.log("Available backups:\n");
      for (const backup of backups) {
        const date = new Date(backup.createdAt).toLocaleString();
        const size = formatBytes(backup.size);
        const type = backup.compressed ? " (compressed)" : "";
        console.log(`  ${backup.name}  ${date}  ${size}${type}`);
      }
    }
    process.exit(0);
  }

  if (flags.backupRestore) {
    await backupService.restoreBackup(flags.backupRestore, {
      dryRun: flags.backupDryRun,
      force: flags.backupForce,
    });
    process.exit(0);
  }

  if (flags.backupClean) {
    const removed = await backupService.cleanBackups({
      keepCount: flags.backupKeep ?? 10,
      dryRun: flags.backupDryRun,
    });
    if (flags.backupDryRun) {
      console.log(`Would remove ${removed} backup(s).`);
    } else {
      console.log(`Removed ${removed} backup(s).`);
    }
    process.exit(0);
  }

  // Default: create backup
  const result = await backupService.createBackup({
    compress: flags.backupCompress,
    dryRun: flags.backupDryRun,
    includeLogs: flags.backupIncludeLogs,
  });
  if (flags.backupDryRun) {
    console.log(`Would create backup: ${result.name}`);
    console.log(`  Files: ${result.fileCount}`);
    console.log(`  Size: ${formatBytes(result.size)}`);
  } else {
    console.log(`✓ Created backup: ${result.name}`);
    console.log(`  Files: ${result.fileCount}`);
    console.log(`  Size: ${formatBytes(result.size)}`);
    if (result.compressed) {
      console.log(`  Compressed: ${result.compressedPath}`);
    }
  }
  process.exit(0);
}

// Handle auth commands
if (command === "login") {
  const {
    COOKIE_LOGIN_HINT,
    DEVICE_LOGIN_UNSUPPORTED_MESSAGE,
    getAuthService,
  } = await import("./services/auth/auth.service.ts");
  const authService = getAuthService();
  const status = authService.getStatus();

  const cookiesFile = cli.flags.cookiesFile as string | undefined;
  const cookiesFromBrowser = cli.flags.cookiesFromBrowser as
    "chrome" | "firefox" | "edge" | "brave" | undefined;

  if (cookiesFile) {
    console.log("Starting YouTube Music login (cookie import from file)...");
    const result = await authService.signInFromCookieFile(cookiesFile);
    if (result.success) {
      console.log("");
      console.log("✓ Successfully signed in to YouTube Music (cookies)");
      process.exit(0);
    } else {
      console.error(`\n✗ Login failed: ${result.error ?? "Unknown error"}`);
      process.exit(1);
    }
  }

  if (cookiesFromBrowser) {
    console.log(
      `Starting YouTube Music login (cookie import from ${cookiesFromBrowser})...`,
    );
    const result = await authService.signInFromBrowser(cookiesFromBrowser);
    if (result.success) {
      console.log("");
      console.log("✓ Successfully signed in to YouTube Music (cookies)");
      process.exit(0);
    } else {
      console.error(`\n✗ Login failed: ${result.error ?? "Unknown error"}`);
      if (process.platform === "win32") {
        console.error(
          "\nOn Windows, browser cookie extraction may fail if the browser is running.\n" +
            "Try closing your browser completely, then retry.\n" +
            "Or export cookies manually and use:\n" +
            "  ymc login --cookies-file <path-to-cookies.txt>\n" +
            "\nTip: Export cookies from Edge via:\n" +
            "  Settings → Cookies → Manage → Export\n" +
            "Then use: ymc login --cookies-file exported-cookies.txt",
        );
      } else {
        console.error(
          "\nTip: You can also sign in using a cookie file:\n" +
            "  ymc login --cookies-file <path-to-cookies.txt>",
        );
      }

      process.exit(1);
    }
  }

  if (status.loggedIn) {
    const accountLabel = status.accountName ?? "YouTube account";
    console.log(`Already signed in as: ${accountLabel}`);
    if (status.method === "cookie") {
      console.log("(Using cookie-based authentication)");
    } else {
      console.log(`\n${DEVICE_LOGIN_UNSUPPORTED_MESSAGE}`);
    }
    process.exit(0);
  }

  console.log("Starting YouTube Music login...");
  console.log("");

  const result = await authService.signIn({
    onProgress: message => {
      console.log(message);
    },
    onDeviceCode: ({ verificationUrl, userCode }) => {
      console.log("");
      console.log(`Open ${verificationUrl} in your browser`);
      console.log(`Enter this code: ${userCode}`);
      console.log("");
      console.log("Waiting for authorization...");
    },
  });

  if (result.success) {
    console.log("");
    console.log("✓ Successfully signed in to YouTube Music!");
    console.log(`\n${DEVICE_LOGIN_UNSUPPORTED_MESSAGE}`);
    process.exit(0);
  } else {
    console.error(`\n✗ Login failed: ${result.error ?? "Unknown error"}`);
    console.error(`\n${COOKIE_LOGIN_HINT}`);
    process.exit(1);
  }
}

if (command === "logout") {
  const { getAuthService } = await import("./services/auth/auth.service.ts");
  const authService = getAuthService();
  const status = authService.getStatus();

  if (!status.loggedIn) {
    console.log("Not signed in.");
    process.exit(0);
  }

  const success = await authService.signOut();
  if (success) {
    console.log("✓ Signed out successfully.");
  } else {
    console.error("✗ Failed to sign out.");
    process.exit(1);
  }
}

if (command === "whoami") {
  const { getAuthService } = await import("./services/auth/auth.service.ts");
  const authService = getAuthService();
  const status = authService.getStatus();

  if (!status.loggedIn) {
    console.log("Not signed in. Run `ymc login` to authenticate.");
    process.exit(0);
  }

  console.log(`Account: ${status.accountName ?? "YouTube account"}`);
  console.log(`Signed in: ${status.signedInAt ?? "Unknown"}`);
  console.log(
    `Token valid: ${status.tokenValid ? "Yes" : "Expired (will refresh)"}`,
  );
  process.exit(0);
}

const isInteractiveTerminal = Boolean(
  process.stdin.isTTY && process.stdout.isTTY,
);

function requiresImmediatePlayback(flags: Flags): boolean {
  return Boolean(
    flags.playTrack ||
    flags.playStdin ||
    flags.searchQuery ||
    flags.playPlaylist,
  );
}

function shouldCheckPlaybackDependencies(
  commandName: string | undefined,
  flags: Flags,
): boolean {
  if (flags.webOnly) {
    return false;
  }

  if (requiresImmediatePlayback(flags)) {
    return true;
  }

  return (
    commandName === undefined ||
    commandName === "suggestions" ||
    commandName === "radio" ||
    commandName === "discover" ||
    Boolean(flags.web)
  );
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function runDirectPlaybackCommand(flags: Flags): Promise<void> {
  if (flags.playStdin) {
    const { parsePlayTargetsFromText } =
      await import("./utils/parse-play-targets.ts");
    const stdinText = await readStdinText();
    const targets = parsePlayTargetsFromText(stdinText);
    if (targets.length === 0) {
      throw new Error("No playable YouTube IDs or URLs found on stdin.");
    }

    for (const target of targets) {
      await runDirectPlaybackCommand({
        ...flags,
        playStdin: false,
        playTrack: target,
      });
    }
    return;
  }

  const musicService = getMusicService();
  const playerService = getPlayerService();
  const config = getConfigService();
  const playbackOptions = {
    volume: flags.volume ?? config.get("volume"),
    speed: 1,
    audioNormalization: config.get("audioNormalization"),
    volumeFadeDuration: config.get("volumeFadeDuration"),
    proxy: config.get("proxy"),
    cookiesFile: config.get("cookiesFile"),
    cookiesFromBrowser: config.get("cookiesFromBrowser"),
    mpvExtraArgs: config.get("mpvExtraArgs"),
  };

  const isDirectAudioUrl = (url: string): boolean => {
    return url.startsWith("http") && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(url);
  };

  let track: Track | null | undefined;
  let directUrl: string | undefined;
  if (flags.playTrack) {
    if (isDirectAudioUrl(flags.playTrack)) {
      directUrl = flags.playTrack;
    } else {
      track = await musicService.getTrack(flags.playTrack);
      if (!track) {
        throw new Error(`Track not found: ${flags.playTrack}`);
      }
    }
  } else if (flags.searchQuery) {
    const response = await musicService.search(flags.searchQuery, {
      type: "songs",
      limit: 1,
    });
    const firstSong = response.results.find(result => result.type === "song");
    if (!firstSong) {
      throw new Error(`No playable tracks found for: "${flags.searchQuery}"`);
    }

    track = firstSong.data as Track;
  } else if (flags.playPlaylist) {
    const local = findPlaylistById(
      config.get("playlists") ?? [],
      flags.playPlaylist,
    );
    const playlist =
      local && local.tracks.length > 0
        ? local
        : await musicService.getPlaylist(flags.playPlaylist);
    track = playlist.tracks[0];
    if (!track) {
      throw new Error(
        `No playable tracks found in playlist: ${flags.playPlaylist}`,
      );
    }
  }

  if (!track && !directUrl) {
    throw new Error("No track resolved for playback command.");
  }

  if (directUrl) {
    console.log(`Playing: ${directUrl}`);
    await playerService.play(directUrl, playbackOptions);
  } else if (track) {
    const artists =
      track.artists.length > 0
        ? track.artists.map(artist => artist.name).join(", ")
        : "Unknown Artist";
    console.log(`Playing: ${track.title} — ${artists}`);
    const resolved = resolveTrackPlayUrl(track, {
      preferLocal: getConfigService().get("preferLocalPlayback") ?? true,
      downloadDirectory: getConfigService().get("downloadDirectory"),
      downloadFormat: getConfigService().get("downloadFormat") ?? "mp3",
    });
    if (resolved.source === "youtube") {
      try {
        resolved.url = await getYtDlpStreamUrl(track.videoId);
      } catch (error) {
        logger.warn("Cli", "Direct stream resolution failed, using watch URL", {
          videoId: track.videoId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (resolved.source === "local") {
      console.log(`Source: local file (${resolved.url})`);
    }
    await playerService.play(resolved.url, playbackOptions);
  }

  // play() resolves once mpv's IPC is connected, not when the track ends.
  // Exiting here would orphan a detached, idle mpv that never quits.
  await waitForDirectPlaybackEnd(playerService);
}

if (command === "plugins") {
  const subCommand = args[0];
  const pluginArg = args[1];

  void (async () => {
    const installer = getPluginInstallerService();
    const updater = getPluginUpdaterService();
    const registry = getPluginRegistryService();

    // Load existing plugins
    await registry.loadAllPlugins();

    switch (subCommand) {
      case "list": {
        const plugins = registry.getAllPlugins();
        if (plugins.length === 0) {
          console.log("No plugins installed.");
        } else {
          console.log("Installed plugins:");
          for (const plugin of plugins) {
            const status = plugin.enabled ? "●" : "○";
            console.log(
              `  ${status} ${plugin.manifest.name} v${plugin.manifest.version}`,
            );
          }
        }
        process.exit(0);
        break;
      }

      case "install": {
        if (!pluginArg) {
          console.error("Usage: youtube-music-cli plugins install <name|url>");
          process.exit(1);
        }

        console.log(`Installing ${pluginArg}...`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let result: any;
        if (pluginArg.startsWith("http")) {
          result = await installer.installFromGitHub(pluginArg);
        } else {
          result = await installer.installFromDefaultRepo(pluginArg);
        }

        if (result.success) {
          console.log(`✓ Successfully installed ${result.pluginId}`);
        } else {
          console.error(`✗ Failed: ${result.error}`);
          process.exit(1);
        }
        process.exit(0);
        break;
      }

      case "remove":
      case "uninstall": {
        if (!pluginArg) {
          console.error("Usage: youtube-music-cli plugins remove <name>");
          process.exit(1);
        }

        console.log(`Removing ${pluginArg}...`);
        try {
          await registry.unloadPlugin(pluginArg);
        } catch {
          // Plugin may not be loaded
        }
        const result = await installer.uninstall(pluginArg);

        if (result.success) {
          console.log(`✓ Successfully removed ${pluginArg}`);
        } else {
          console.error(`✗ Failed: ${result.error}`);
          process.exit(1);
        }
        process.exit(0);
        break;
      }

      case "update": {
        if (!pluginArg) {
          console.error("Usage: youtube-music-cli plugins update <name>");
          process.exit(1);
        }

        console.log(`Updating ${pluginArg}...`);
        const result = await updater.updatePlugin(pluginArg);

        if (result.success) {
          console.log(
            `✓ Updated ${pluginArg} from ${result.oldVersion} to ${result.newVersion}`,
          );
        } else {
          console.error(`✗ Failed: ${result.error}`);
          process.exit(1);
        }
        process.exit(0);
        break;
      }

      case "enable": {
        if (!pluginArg) {
          console.error("Usage: youtube-music-cli plugins enable <name>");
          process.exit(1);
        }

        try {
          await registry.enablePlugin(pluginArg);
          console.log(`✓ Enabled ${pluginArg}`);
        } catch (error) {
          console.error(
            `✗ Failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
        process.exit(0);
        break;
      }

      case "disable": {
        if (!pluginArg) {
          console.error("Usage: youtube-music-cli plugins disable <name>");
          process.exit(1);
        }

        try {
          await registry.disablePlugin(pluginArg);
          console.log(`✓ Disabled ${pluginArg}`);
        } catch (error) {
          console.error(
            `✗ Failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
        process.exit(0);
        break;
      }

      default:
        console.error(
          "Usage: youtube-music-cli plugins <list|install|remove|update|enable|disable>",
        );
        process.exit(1);
    }
  })();
} else {
  // Handle other direct commands

  if (command === "completions") {
    const shell = args[0] as ShellType | undefined;
    const validShells: ShellType[] = ["bash", "zsh", "powershell", "fish"];
    if (!shell || !validShells.includes(shell)) {
      console.error(
        "Usage: youtube-music-cli completions <bash|zsh|powershell|fish>",
      );
      process.exit(1);
    }

    console.log(generateCompletion(shell));
    process.exit(0);
  } else if (command === "update") {
    const targetVersion = args[0];
    const autoUpdate = getAutoUpdateService();
    const channel = autoUpdate.detectChannel();
    const dryRun = Boolean(cli.flags.dryRun);
    const checkOnly = Boolean(cli.flags.check);

    console.log(`Detected install channel: ${channel}`);
    console.log(
      checkOnly ? "Checking for updates..." : "Checking and updating...",
    );

    const result = await autoUpdate.update(targetVersion, {
      dryRun,
      checkOnly,
    });

    if (result.success) {
      console.log(`\n✓ ${result.message}`);
      process.exit(0);
    } else {
      console.error(`\n✗ ${result.message}`);
      process.exit(1);
    }
  } else if (
    command === "play" &&
    (Boolean(cli.flags.stdin) || args[0] === "--stdin")
  ) {
    (cli.flags as Flags).playStdin = true;
  } else if (command === "play" && args[0]) {
    // Play specific track
    (cli.flags as Flags).playTrack = args[0];
  } else if (command === "search" && args[0]) {
    // Search for query
    (cli.flags as Flags).searchQuery = args.join(" ");
  } else if (command === "playlist") {
    const playlistArg = args[0];
    if (playlistArg === "list") {
      // Handled below as a one-shot command
    } else if (playlistArg) {
      (cli.flags as Flags).playPlaylist = playlistArg;
    } else if (typeof cli.flags.name === "string" && cli.flags.name.trim()) {
      const matches = findPlaylistsByName(
        getConfigService().get("playlists") ?? [],
        cli.flags.name,
      );
      if (matches.length === 0) {
        console.error(
          `No local playlist named "${cli.flags.name.trim()}".\n` +
            "List playlists with: ymc playlist list",
        );
        process.exit(1);
      }
      if (matches.length > 1) {
        console.error(
          `Multiple local playlists named "${cli.flags.name.trim()}":\n`,
        );
        for (const match of matches) {
          console.error(
            `  ${match.name} (${match.tracks.length} tracks) [${match.playlistId}]`,
          );
        }
        console.error("\nPlay one by id: ymc playlist <playlist-id>");
        process.exit(1);
      }
      (cli.flags as Flags).playPlaylist = matches[0]!.playlistId;
    }
  } else if (command === "suggestions") {
    // Show suggestions
    (cli.flags as Flags).showSuggestions = true;
  } else if (command === "radio" && args[0]) {
    // Start radio from track ID
    (cli.flags as Flags).radioSeed = {
      type: "track",
      id: args[0],
      name: args[0],
    };
  } else if (command === "discover") {
    (cli.flags as Flags).radioSeed = {
      type: "discovery",
      id: "discovery",
      name: "Discovery Queue",
    };
  } else if (command === "pause") {
    (cli.flags as Flags).action = "pause";
  } else if (command === "resume") {
    (cli.flags as Flags).action = "resume";
  } else if (command === "skip") {
    (cli.flags as Flags).action = "next";
  } else if (command === "back") {
    (cli.flags as Flags).action = "previous";
  }

  const flags = cli.flags as Flags;

  // Check for immersive Windows mode
  if (flags.win32 && process.platform === "win32") {
    void (async () => {
      try {
        const { startImmersiveApp } =
          await import("./immersive/immersive-app.ts");
        await startImmersiveApp({
          flags,
          discoMode: process.env.DISCO_MODE === "true",
        });
      } catch (error) {
        console.error(
          `Failed to start immersive mode: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exit(1);
      }
    })();
  } else {
    const shouldRunDirectPlayback =
      requiresImmediatePlayback(flags) &&
      (flags.headless || !isInteractiveTerminal);

    if (command === "playlist" && args[0] === "list") {
      const playlists = getConfigService().get("playlists") ?? [];
      if (playlists.length === 0) {
        console.log("No local playlists found. Sync or import one with:");
        console.log('  ymc sync "https://music.youtube.com/playlist?list=..."');
        console.log("  ymc import youtube <url-or-id>");
        process.exit(0);
      }
      console.log("Local playlists:\n");
      for (let i = 0; i < playlists.length; i++) {
        const p = playlists[i]!;
        console.log(
          `${i + 1}. ${p.name} (${p.tracks.length} tracks) [${p.playlistId}]`,
        );
      }
      process.exit(0);
    } else if (shouldRunDirectPlayback) {
      void (async () => {
        const dependencyCheck = await ensurePlaybackDependencies({
          interactive: isInteractiveTerminal,
        });
        if (!dependencyCheck.ready) {
          process.exit(1);
          return;
        }

        try {
          await runDirectPlaybackCommand(flags);
          process.exit(0);
        } catch (error) {
          console.error(
            `✗ Playback failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
      })();
    } else if (command === "sync") {
      // Handle sync command
      void (async () => {
        const { getSyncService } =
          await import("./services/sync/sync.service.ts");
        const syncService = getSyncService();

        // Check authentication
        if (!syncService.isAuthenticated()) {
          console.error(
            "You must be signed in to sync playlists.\n" +
              "Run: ymc login\n" +
              "Or sign in with cookies: ymc login --cookies-file <path>",
          );
          process.exit(1);
        }

        const subcommand = args[0];

        if (!subcommand || subcommand === "help") {
          console.log(`youtube-music-cli sync

Usage:
  ymc sync <playlist-id|ytm-url>   Pull a YTM playlist into local config
  ymc sync <list-index>            Re-pull by number from sync list
  ymc sync push <playlist-id>      Push local membership edits back to YTM
  ymc sync search <query>          Search YTM playlists to sync
  ymc sync list                    List locally synced playlists

Options:
  --name <name>                    Custom local name on pull
  --on-conflict <abort|remote|local>
                                   Push conflict strategy (default: abort)
                                   abort  — report both diffs, change nothing
                                   remote — re-pull, discard local membership edits
                                   local  — apply local add/remove onto remote
                                           (keeps remote-only tracks; removals
                                           drop one occurrence per video id)

Examples:
  ymc sync "https://music.youtube.com/playlist?list=VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP"
  ymc sync VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP --name "My Chill Mix"
  ymc sync 1
  ymc sync push VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP
  ymc sync push VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP --on-conflict local
  ymc sync search "lofi hip hop"
  ymc sync list
`);
          process.exit(0);
        }

        if (subcommand === "push") {
          const playlistId = args[1];
          if (!playlistId) {
            console.error("Usage: ymc sync push <playlist-id|ytm-url>");
            process.exit(1);
          }

          const rawConflict = (cli.flags.onConflict as string | undefined)
            ?.trim()
            .toLowerCase();
          const onConflict =
            rawConflict === "remote" || rawConflict === "local"
              ? rawConflict
              : rawConflict === "abort" || !rawConflict
                ? "abort"
                : null;

          if (!onConflict) {
            console.error(
              `Invalid --on-conflict value: ${cli.flags.onConflict}\n` +
                "Use: abort | remote | local",
            );
            process.exit(1);
          }

          const result = await syncService.pushPlaylist(playlistId, {
            onConflict,
            onProgress: progress => {
              console.log(`  ${progress.message}`);
            },
          });

          if (result.status === "conflict") {
            const conflict = result.conflict!;
            console.error(
              `\n✗ Conflict pushing "${result.playlistName}": both local and remote changed since the last sync.`,
            );
            console.error(
              `  Local:  +${conflict.localAdds.length}/-${conflict.localRemoves.length}`,
            );
            if (conflict.localAdds.length > 0) {
              console.error(`    adds: ${conflict.localAdds.join(", ")}`);
            }
            if (conflict.localRemoves.length > 0) {
              console.error(`    removes: ${conflict.localRemoves.join(", ")}`);
            }
            console.error(
              `  Remote: +${conflict.remoteAdds.length}/-${conflict.remoteRemoves.length}`,
            );
            if (conflict.remoteAdds.length > 0) {
              console.error(`    adds: ${conflict.remoteAdds.join(", ")}`);
            }
            if (conflict.remoteRemoves.length > 0) {
              console.error(
                `    removes: ${conflict.remoteRemoves.join(", ")}`,
              );
            }
            console.error(
              "\nRe-run with --on-conflict remote (take remote) or --on-conflict local (apply local delta).",
            );
            process.exit(1);
          }

          try {
            await getConfigService().flush();
          } catch (error) {
            console.error(
              `\n✗ Failed to save config: ${error instanceof Error ? error.message : String(error)}`,
            );
            process.exit(1);
          }

          if (result.status === "noop") {
            console.log(
              `\n✓ Nothing to push for "${result.playlistName}" (already in sync).`,
            );
            process.exit(0);
          }

          if (result.status === "pulled") {
            console.log(
              `\n✓ Refreshed "${result.playlistName}" from remote (${result.trackCount} tracks; +${result.added}/-${result.removed}).`,
            );
            process.exit(0);
          }

          console.log(
            `\n✓ Pushed "${result.playlistName}" (+${result.added}/-${result.removed}; now ${result.trackCount} tracks).`,
          );
          console.log(
            "Note: removals drop one occurrence per video id if duplicates exist.",
          );
          process.exit(0);
        }

        if (subcommand === "list") {
          const playlists = syncService.listPlaylists();
          if (playlists.length === 0) {
            console.log("No synced playlists found. Sync one with:");
            console.log(
              '  ymc sync "https://music.youtube.com/playlist?list=..."',
            );
            process.exit(0);
          }
          console.log("Synced playlists:\n");
          for (let i = 0; i < playlists.length; i++) {
            const p = playlists[i]!;
            console.log(
              `${i + 1}. ${p.name} (${p.tracks.length} tracks) [${p.playlistId}]`,
            );
          }
          process.exit(0);
        }

        if (subcommand === "search") {
          const query = args.slice(1).join(" ");
          if (!query) {
            console.error("Usage: ymc sync search <query>");
            process.exit(1);
          }

          console.log(`Searching YouTube Music playlists for "${query}"...`);
          const results = await syncService.searchPlaylists(query, 10);

          if (results.length === 0) {
            console.log("No playlists found.");
            process.exit(0);
          }

          console.log(
            `\nFound ${results.length} YouTube Music search results (not your local library):\n`,
          );
          for (let i = 0; i < results.length; i++) {
            const p = results[i]!;
            console.log(`${i + 1}. ${p.name} [${p.playlistId}]`);
          }

          console.log("\nTo sync one of these, run: ymc sync <playlist-id>");
          process.exit(0);
        }

        // Default: sync by ID/URL or list index from `ymc sync list`
        const resolved = resolveSyncPlaylistArg(
          subcommand,
          syncService.listPlaylists(),
        );
        const playlistId = resolved.playlistId;
        const customName = cli.flags.name;

        if (resolved.fromIndex) {
          console.log(
            `  Using list index ${subcommand} → playlist id ${playlistId}`,
          );
        }

        const result = await syncService.syncPlaylist(
          playlistId,
          customName,
          progress => {
            console.log(`  ${progress.message}`);
          },
        );

        try {
          await getConfigService().flush();
        } catch (error) {
          console.error(
            `\n✗ Failed to save config: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }

        const diffSummary = `+${result.added}/-${result.removed}/=${result.unchanged}`;
        if (result.wasUpdated) {
          console.log(
            `\n✓ Updated playlist "${result.playlistName}" (${result.trackCount} tracks; ${diffSummary})`,
          );
        } else {
          console.log(
            `\n✓ Synced playlist "${result.playlistName}" (${result.trackCount} tracks; ${diffSummary})`,
          );
        }
        console.log(`Playlist id: ${result.playlistId}`);
        console.log("Saved to local config.");
        process.exit(0);
      })().catch(error => {
        console.error(
          `\n✗ Sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exit(1);
      });
    } else if (command === "import") {
      // Handle import commands
      void (async () => {
        const source = args[0];
        const url = args[1];

        if (!source || !url) {
          console.error(
            "Usage: youtube-music-cli import <spotify|youtube> <url-or-id>",
          );
          process.exit(1);
        }

        if (source !== "spotify" && source !== "youtube") {
          console.error('Invalid source. Use "spotify" or "youtube".');
          process.exit(1);
        }

        const importService = getImportService();
        const customName = cli.flags.name;

        try {
          console.log(`Importing ${source} playlist...`);
          const result = await importService.importPlaylist(
            source,
            url,
            customName,
          );

          try {
            await getConfigService().flush();
          } catch (error) {
            console.error(
              `\n✗ Failed to save config: ${error instanceof Error ? error.message : String(error)}`,
            );
            process.exit(1);
          }

          console.log(`\n✓ Import completed!`);
          console.log(`  Playlist: ${result.playlistName}`);
          console.log(`  Playlist id: ${result.playlistId}`);
          console.log(`  Matched: ${result.matched}/${result.total} tracks`);

          if (result.errors.length > 0) {
            console.log(`\nErrors:`);
            for (const error of result.errors.slice(0, 10)) {
              console.log(`  - ${error}`);
            }
            if (result.errors.length > 10) {
              console.log(`  ... and ${result.errors.length - 10} more`);
            }
          }

          process.exit(0);
        } catch (error) {
          console.error(
            `✗ Import failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
      })();
    } else if (flags.web || flags.webOnly) {
      // Handle web server flags
      void (async () => {
        const webManager = getWebServerManager();

        try {
          if (shouldCheckPlaybackDependencies(command, flags)) {
            const dependencyCheck = await ensurePlaybackDependencies({
              interactive: isInteractiveTerminal,
            });
            if (!dependencyCheck.ready && requiresImmediatePlayback(flags)) {
              process.exit(1);
              return;
            }
          }

          await webManager.start({
            enabled: true,
            host: flags.host ?? DEFAULT_WEB_HOST,
            port: flags.port ?? DEFAULT_WEB_PORT,
            webOnly: flags.webOnly,
            auth: flags.webAuth,
          });

          const serverUrl = webManager.getServerUrl();
          console.log(`Web UI server running at: ${serverUrl}`);

          // If web-only mode, just keep the server running
          if (flags.webOnly) {
            console.log("Running in web-only mode. Press Ctrl+C to exit.");
            // Keep process alive
            process.on("SIGINT", () => {
              console.log("\nShutting down web server...");
              void webManager.stop().then(() => process.exit(0));
            });
          } else {
            // Also render the CLI UI
            render(<App flags={flags} />);
          }
        } catch (error) {
          console.error(
            `Failed to start web server: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
      })();
    } else {
      void (async () => {
        if (shouldCheckPlaybackDependencies(command, flags)) {
          const dependencyCheck = await ensurePlaybackDependencies({
            interactive: isInteractiveTerminal,
          });
          if (!dependencyCheck.ready && requiresImmediatePlayback(flags)) {
            process.exit(1);
            return;
          }
        }

        // Check for updates before rendering the app (skip in web-only mode)
        if (!flags.webOnly) {
          const versionCheck = getVersionCheckService();
          const config = getConfigService();
          const lastCheck = config.getLastVersionCheck();

          if (versionCheck.shouldCheck(lastCheck)) {
            const result = await versionCheck.checkForUpdates(APP_VERSION);
            config.setLastVersionCheck(versionCheck.markChecked());

            if (result.hasUpdate) {
              console.log("");
              console.log(
                ` Update available: ${APP_VERSION} → ${result.latestVersion}`,
              );
              console.log("Run: npm install -g @involvex/youtube-music-cli");
              console.log("");
            }
          }
        }

        // Render the app
        render(<App flags={flags} />);
      })();
    }
  }
}
