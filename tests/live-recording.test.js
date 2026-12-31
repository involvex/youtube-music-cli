import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const streamUrl = "https://ice1.somafm.com/groovesalad-128-mp3";

class FakeProcess extends EventEmitter {
  constructor() {
    super();
    this.pid = 4242;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.signals = [];
    this.exited = false;
    this.onKill = null;
  }

  kill(signal) {
    this.signals.push(signal);
    this.onKill?.(signal, this);
    return true;
  }

  exit(code, signal = null) {
    if (this.exited) {
      return;
    }
    this.exited = true;
    this.emit("exit", code, signal);
  }
}

function outputBaseFromArgs(args) {
  const template = args[args.indexOf("--output") + 1];
  return template.replace(/%%/g, "%").replace(/\.%\(ext\)s$/, "");
}

function makeService(tweaks = {}) {
  return import("../source/services/recording/live-recording.service.ts").then(
    async mod => {
      const processes = [];
      const spawnProcess = (command, args) => {
        const proc = new FakeProcess();
        proc.command = command;
        proc.args = args;
        processes.push(proc);
        tweaks.onSpawn?.(proc, args);
        return proc;
      };
      const service = new mod.LiveRecordingService({
        spawnProcess,
        stopGraceMs: 25,
        directory: tweaks.directory,
        enabled: tweaks.enabled,
      });
      return { mod, service, processes };
    },
  );
}

function tmpDir() {
  return mkdtempSync(path.join(os.tmpdir(), "ymc-record-"));
}

afterEach(async () => {
  const { resetLiveRecordingServiceForTests } =
    await import("../source/services/recording/live-recording.service.ts");
  resetLiveRecordingServiceForTests();
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const { CONFIG_DIR } = await import("../source/utils/constants.ts");
  getConfigService().set("recordingsEnabled", true);
  getConfigService().set(
    "recordingDirectory",
    path.join(CONFIG_DIR, "recordings"),
  );
});

test("buildYtDlpRecordArgs builds a templated bestaudio recording command", async () => {
  const { buildYtDlpRecordArgs } =
    await import("../source/services/recording/live-recording.service.ts");

  const args = buildYtDlpRecordArgs({
    url: streamUrl,
    outputBase: "/tmp/rec/100% Live [soma] 2026-01-01_000000",
    cookiesFile: "/tmp/cookies.txt",
  });

  expect(args[0]).toBe("--no-playlist");
  expect(args).toContain("-f");
  expect(args[args.indexOf("-f") + 1]).toBe("bestaudio/best");
  // Literal % in names must be escaped for yt-dlp's output template.
  expect(args[args.indexOf("--output") + 1]).toBe(
    "/tmp/rec/100%% Live [soma] 2026-01-01_000000.%(ext)s",
  );
  expect(args).toContain("--cookies");
  expect(args[args.length - 1]).toBe(streamUrl);
});

test("resolveRecordingTarget resolves ids, URLs, and video ids; rejects junk", async () => {
  const { resolveRecordingTarget } =
    await import("../source/services/recording/live-recording.service.ts");

  expect(resolveRecordingTarget("soma-groove")).toEqual({
    name: "SomaFM — Groove Salad",
    url: streamUrl,
    sourceTag: "soma-groove",
  });
  expect(resolveRecordingTarget("SOMA-GROOVE").sourceTag).toBe("soma-groove");
  expect(resolveRecordingTarget(streamUrl)).toEqual({
    name: "groovesalad-128-mp3",
    url: streamUrl,
    sourceTag: "groovesalad-128-mp3",
  });
  expect(
    resolveRecordingTarget("https://www.youtube.com/@LofiGirl/live"),
  ).toEqual({
    name: "LofiGirl-live",
    url: "https://www.youtube.com/@LofiGirl/live",
    sourceTag: "LofiGirl-live",
  });
  expect(resolveRecordingTarget("dQw4w9WgXcQ")).toEqual({
    name: "YouTube dQw4w9WgXcQ",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    sourceTag: "dQw4w9WgXcQ",
  });
  expect(resolveRecordingTarget("youtube.com/watch?v=dQw4w9WgXcQ").url).toBe(
    "https://youtube.com/watch?v=dQw4w9WgXcQ",
  );

  for (const bad of ["", "nope-not-a-stream", "file:///etc/passwd"]) {
    let message = "";
    try {
      resolveRecordingTarget(bad);
    } catch (error) {
      message = error.message;
    }
    expect(message.length).toBeGreaterThan(0);
  }
  try {
    resolveRecordingTarget("file:///etc/passwd");
  } catch (error) {
    expect(error.message).toContain("Unsupported stream URL scheme");
  }
});

test("buildRecordingBasePath sanitizes names and cannot escape the directory", async () => {
  const { buildRecordingBasePath } =
    await import("../source/services/recording/live-recording.service.ts");
  const directory = tmpDir();
  const base = buildRecordingBasePath(
    directory,
    {
      name: "../../etc:evil*?<>|",
      url: streamUrl,
      sourceTag: "../escape",
    },
    new Date("2026-12-31T23:31:00Z"),
  );

  expect(path.dirname(base)).toBe(directory);
  const fileName = path.basename(base);
  // Single path segment: no separators, and never a "." / ".." segment.
  expect(fileName.split(/[\\/]/)).toHaveLength(1);
  expect(fileName.startsWith(".")).toBe(false);
  expect(fileName.includes(":")).toBe(false);
  expect(fileName.includes("*")).toBe(false);
  expect(fileName.includes("?")).toBe(false);
  expect(fileName).toContain("2026-12-31_233100");
});

test("start then stop finalizes the recording via SIGINT only", async () => {
  const directory = tmpDir();
  const { service, processes } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      proc.onKill = signal => {
        if (signal === "SIGINT") {
          const base = outputBaseFromArgs(args);
          writeFileSync(`${base}.mp3`, "fake-audio-bytes");
          proc.exit(0);
        }
      };
    },
  });

  await service.start("soma-groove");
  expect(service.isRecording()).toBe(true);
  expect(service.getActiveRecording()?.name).toContain("Groove Salad");
  expect(processes).toHaveLength(1);
  expect(processes[0].command).toBe("yt-dlp");
  expect(processes[0].args[processes[0].args.length - 1]).toBe(streamUrl);

  const result = await service.stop();
  expect(processes[0].signals).toEqual(["SIGINT"]);
  expect(result.status).toBe("finished");
  expect(result.filePath.endsWith(".mp3")).toBe(true);
  expect(existsSync(result.filePath)).toBe(true);
  expect(result.bytes).toBeGreaterThan(0);
  expect(service.isRecording()).toBe(false);
  expect(service.getActiveRecording()).toBe(null);
  expect(await service.stop()).toBe(null);
});

test("stop escalates SIGINT -> SIGTERM -> SIGKILL when yt-dlp ignores signals", async () => {
  const directory = tmpDir();
  const { service, processes } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      proc.onKill = signal => {
        if (signal === "SIGKILL") {
          writeFileSync(`${outputBaseFromArgs(args)}.mp3`, "salvaged");
          proc.exit(null, "SIGKILL");
        }
      };
    },
  });

  await service.start(streamUrl);
  const result = await service.stop();
  expect(processes[0].signals).toEqual(["SIGINT", "SIGTERM", "SIGKILL"]);
  expect(result.status).toBe("finished");
  expect(result.filePath).not.toBe(null);
  expect(service.isRecording()).toBe(false);
});

test("natural stream end finishes the recording without any signal", async () => {
  const directory = tmpDir();
  const { service, processes } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      setTimeout(() => {
        writeFileSync(`${outputBaseFromArgs(args)}.mp3`, "complete");
        proc.exit(0);
      }, 5);
    },
  });

  const session = await service.start(streamUrl);
  const result = await session.done;
  expect(result.status).toBe("finished");
  expect(processes[0].signals).toEqual([]);
  expect(service.isRecording()).toBe(false);
});

test("yt-dlp failure surfaces stderr and clears the recording state", async () => {
  const directory = tmpDir();
  const { service } = await makeService({
    directory,
    onSpawn: proc => {
      setTimeout(() => {
        proc.stderr.emit("data", "ERROR: unable to download video data");
        proc.exit(1);
      }, 5);
    },
  });

  const session = await service.start(streamUrl);
  const result = await session.done;
  expect(result.status).toBe("error");
  expect(result.error).toContain("unable to download video data");
  expect(result.filePath).toBe(null);
  expect(service.isRecording()).toBe(false);
});

test("spawn failure (yt-dlp missing) is reported and leaves no stuck state", async () => {
  const directory = tmpDir();
  const { service } = await makeService({
    directory,
    onSpawn: proc => {
      setTimeout(() => {
        proc.emit("error", new Error("spawn yt-dlp ENOENT"));
      }, 5);
    },
  });

  const session = await service.start(streamUrl);
  const result = await session.done;
  expect(result.status).toBe("error");
  expect(result.error).toContain("Failed to start yt-dlp");
  expect(result.error).toContain("ENOENT");
  expect(service.isRecording()).toBe(false);
});

test("starting a second recording while one runs is rejected", async () => {
  const directory = tmpDir();
  const { service } = await makeService({ directory });

  await service.start(streamUrl);
  let message = "";
  try {
    await service.start(streamUrl);
  } catch (error) {
    message = error.message;
  }
  expect(message).toContain("already in progress");
  await service.cancel();
  expect(service.isRecording()).toBe(false);
});

test("cancel stops the process and deletes partial and final files", async () => {
  const directory = tmpDir();
  const { service } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      const base = outputBaseFromArgs(args);
      writeFileSync(`${base}.mp3.part`, "partial-bytes");
      writeFileSync(`${base}.mp3`, "should-be-discarded");
      proc.onKill = signal => {
        if (signal === "SIGINT") {
          proc.exit(0);
        }
      };
    },
  });

  await service.start(streamUrl);
  const result = await service.cancel();
  expect(result.status).toBe("cancelled");
  expect(result.filePath).toBe(null);
  expect(readdirSync(directory)).toEqual([]);
  expect(service.isRecording()).toBe(false);
});

test("a lone .part file is finalized to its final name on stop", async () => {
  const directory = tmpDir();
  const { service } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      writeFileSync(`${outputBaseFromArgs(args)}.mp3.part`, "kept-bytes");
      proc.onKill = signal => {
        if (signal === "SIGINT") {
          proc.exit(0);
        }
      };
    },
  });

  const session = await service.start(streamUrl);
  const result = await service.stop();
  expect(result.status).toBe("finished");
  expect(result.filePath.endsWith(".mp3")).toBe(true);
  expect(existsSync(result.filePath)).toBe(true);
  expect(existsSync(`${session.outputBase}.mp3.part`)).toBe(false);
});

test("duration limit stops the recording automatically", async () => {
  const directory = tmpDir();
  const { service, processes } = await makeService({
    directory,
    onSpawn: (proc, args) => {
      proc.onKill = signal => {
        if (signal === "SIGINT") {
          writeFileSync(`${outputBaseFromArgs(args)}.mp3`, "timed");
          proc.exit(0);
        }
      };
    },
  });

  const session = await service.start(streamUrl, { durationSeconds: 0.05 });
  const result = await session.done;
  expect(result.status).toBe("finished");
  expect(processes[0].signals).toEqual(["SIGINT"]);
  expect(service.isRecording()).toBe(false);
});

test("invalid duration and disabled recordings are rejected before spawn", async () => {
  const directory = tmpDir();
  const { service, processes } = await makeService({ directory });

  let durationMessage = "";
  try {
    await service.start(streamUrl, { durationSeconds: 0 });
  } catch (error) {
    durationMessage = error.message;
  }
  expect(durationMessage).toContain("positive number of seconds");
  expect(processes).toHaveLength(0);

  const disabled = await makeService({ directory, enabled: false });
  let enabledMessage = "";
  try {
    await disabled.service.start(streamUrl);
  } catch (error) {
    enabledMessage = error.message;
  }
  expect(enabledMessage).toContain("disabled");
  expect(disabled.processes).toHaveLength(0);
});

test("recordings directory resolves config value, then downloadDirectory fallback", async () => {
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const configured = tmpDir();
  const downloads = tmpDir();
  const { service } = await makeService({});

  const config = getConfigService();
  config.set("recordingDirectory", configured);
  config.set("downloadDirectory", downloads);
  expect(service.resolveRecordingsDirectory()).toBe(path.resolve(configured));
  expect(service.resolveRecordingsDirectory(tmpDir())).not.toBe(
    path.resolve(configured),
  );

  config.set("recordingDirectory", undefined);
  expect(service.resolveRecordingsDirectory()).toBe(
    path.join(path.resolve(downloads), "recordings"),
  );
});

test("immersive live overlay maps Ctrl+R to record and renders the REC marker", async () => {
  const {
    createLiveStreamsOverlayState,
    handleLiveStreamsOverlayInput,
    openLiveStreamsOverlay,
    renderLiveStreamsOverlay,
  } = await import("../source/immersive/ui/live-streams-overlay.ts");
  const { FrameBuffer } =
    await import("../source/immersive/renderer/frame-buffer.ts");
  const { parseKeyName } =
    await import("../source/immersive/input/key-parser.ts");

  expect(parseKeyName("\x12")).toBe("Ctrl+R");

  const state = createLiveStreamsOverlayState();
  openLiveStreamsOverlay(state);
  expect(handleLiveStreamsOverlayInput(state, "Ctrl+R")).toBe("record");
  expect(handleLiveStreamsOverlayInput(state, "ctrl+r")).toBe("record");
  expect(state.recordingStreamId).toBe(null);

  state.recordingStreamId = state.streams[0].id;
  const fb = new FrameBuffer(80, 24);
  renderLiveStreamsOverlay(fb, 80, 24, state);
  const text = fb.cells
    .map(row => row.map(cell => cell.char).join(""))
    .join("\n");
  expect(text).toContain("REC");
});

test("recordingMaxMinutes applies a default duration cap", async () => {
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const config = getConfigService();
  const previous = config.get("recordingMaxMinutes");
  config.set("recordingMaxMinutes", 1);

  const originalSetTimeout = globalThis.setTimeout;
  let scheduledMs = null;
  globalThis.setTimeout = (fn, ms) => {
    scheduledMs = ms;
    return originalSetTimeout(fn, 60_000);
  };

  try {
    const directory = tmpDir();
    const { service, processes } = await makeService({ directory });
    await service.start(streamUrl);
    expect(scheduledMs).toBe(60_000);
    processes[0].exit(0);
    await service.getLastRecording()?.done;
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    config.set("recordingMaxMinutes", previous ?? 0);
  }
});

test("completions and keybindings expose the record command", async () => {
  const { COMMANDS, generateCompletion } =
    await import("../source/services/completions/completions.service.ts");
  const { KEYBINDINGS } = await import("../source/utils/constants.ts");

  expect(COMMANDS.includes("record")).toBe(true);
  expect(KEYBINDINGS.RECORD_STREAM).toEqual(["ctrl+shift+r"]);
  for (const shell of ["bash", "zsh", "powershell", "fish"]) {
    const script = generateCompletion(shell);
    expect(script.includes("record")).toBe(true);
    expect(script.includes("duration")).toBe(true);
  }
  for (const shell of ["bash", "zsh", "powershell"]) {
    expect(generateCompletion(shell).includes("--duration")).toBe(true);
  }
});
