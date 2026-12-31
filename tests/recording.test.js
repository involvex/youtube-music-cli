import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

afterEach(async () => {
  const { resetDownloadServiceForTests } =
    await import("../source/services/download/download.service.ts");
  resetDownloadServiceForTests();
});

test("recordingMaxMinutes defaults to 0 and normalizes invalid values", async () => {
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const { DEFAULT_RECORDING_MAX_MINUTES, normalizeRecordingMaxMinutes } =
    await import("../source/types/config.types.ts");

  expect(DEFAULT_RECORDING_MAX_MINUTES).toBe(0);
  expect(normalizeRecordingMaxMinutes(undefined)).toBe(0);
  expect(normalizeRecordingMaxMinutes(-4)).toBe(0);
  expect(normalizeRecordingMaxMinutes(15.9)).toBe(15);
  expect(
    getConfigService().get("recordingMaxMinutes") === undefined ||
      typeof getConfigService().get("recordingMaxMinutes") === "number",
  ).toBe(true);
});

test("recording destination paths include Recordings folder and timestamp", async () => {
  const { getRecordingDestinationPath, extractYoutubeVideoId } =
    await import("../source/utils/local-track.ts");
  const { formatRecordingTimestamp } =
    await import("../source/utils/download-path.ts");

  const stamp = formatRecordingTimestamp(new Date("2026-12-31T15:04:05"));
  expect(stamp).toBe("20261231-150405");

  const dest = getRecordingDestinationPath(
    "Lofi Girl",
    "lofi-girl",
    "/tmp/dl",
    "mp3",
    stamp,
  );
  expect(dest.includes(`${path.sep}Recordings${path.sep}`)).toBe(true);
  expect(dest.endsWith("Lofi Girl [lofi-girl] 20261231-150405.mp3")).toBe(true);

  expect(extractYoutubeVideoId("Jq4bXit1Ees")).toBe("Jq4bXit1Ees");
  expect(
    extractYoutubeVideoId("https://www.youtube.com/watch?v=Jq4bXit1Ees"),
  ).toBe("Jq4bXit1Ees");
  expect(extractYoutubeVideoId("https://youtu.be/Jq4bXit1Ees")).toBe(
    "Jq4bXit1Ees",
  );
  expect(extractYoutubeVideoId("lofi-girl")).toBe(null);
});

test("COMMANDS and completions include record", async () => {
  const { COMMANDS, generateCompletion } =
    await import("../source/services/completions/completions.service.ts");
  expect(COMMANDS.includes("record")).toBe(true);
  for (const shell of ["bash", "zsh", "powershell", "fish"]) {
    const script = generateCompletion(shell);
    expect(script.includes("record")).toBe(true);
  }
});

test("RECORD keybinding is shift+d", async () => {
  const { KEYBINDINGS } = await import("../source/utils/constants.ts");
  expect(KEYBINDINGS.RECORD).toEqual(["shift+d"]);
});

test("web remote config accepts recordingMaxMinutes", async () => {
  const { filterWebRemoteConfig } =
    await import("../source/services/web/web-config-policy.ts");
  expect(
    filterWebRemoteConfig({ recordingMaxMinutes: 30, volume: 10 }),
  ).toEqual({ recordingMaxMinutes: 30, volume: 10 });
  expect(filterWebRemoteConfig({ recordingMaxMinutes: -1 })).toEqual({
    recordingMaxMinutes: 0,
  });
});

function hangUntilAbort(signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(
        Object.assign(new Error("Download cancelled."), {
          name: "DownloadCancelledError",
        }),
      );
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function setupRecordingService() {
  const {
    DownloadCancelledError,
    getDownloadService,
    resetDownloadServiceForTests,
  } = await import("../source/services/download/download.service.ts");
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");

  resetDownloadServiceForTests();
  const root = mkdtempSync(path.join(os.tmpdir(), "ymc-rec-"));
  const config = getConfigService();
  config.set("downloadsEnabled", true);
  config.set("downloadDirectory", root);
  config.set("downloadFormat", "mp3");
  config.set("recordingMaxMinutes", 0);

  const service = getDownloadService();
  service.runRecordingProcess = async (command, args, signal) => {
    if (command === "ffmpeg" && args?.[0] === "-version") {
      return { stdout: "ffmpeg", stderr: "" };
    }
    if (command === "ffmpeg") {
      const dest = args[args.length - 1];
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, "converted-bytes");
      return { stdout: "", stderr: "" };
    }

    const outputFlag = args.indexOf("--output");
    const streamRecord = args.find(arg =>
      String(arg).startsWith("--stream-record="),
    );
    const outputPath =
      outputFlag >= 0
        ? args[outputFlag + 1]
        : streamRecord
          ? String(streamRecord).slice("--stream-record=".length)
          : null;
    if (outputPath) {
      mkdirSync(path.dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, "live-bytes");
    }

    try {
      await hangUntilAbort(signal);
    } catch {
      throw new DownloadCancelledError();
    }
    return { stdout: "", stderr: "" };
  };

  return { service, root };
}

test("recording start/stop writes a timestamped file", async () => {
  const { service, root } = await setupRecordingService();

  await service.startRecording({
    url: "https://www.youtube.com/watch?v=Jq4bXit1Ees",
    title: "Luxnova",
    id: "coding-synth",
  });
  expect(service.isRecording()).toBe(true);

  const result = await service.stopRecording("user");
  expect(service.isRecording()).toBe(false);
  expect(result?.stoppedBy).toBe("user");
  expect(result?.outputPath).toBeTruthy();
  expect(existsSync(result.outputPath)).toBe(true);
  expect(result.outputPath.startsWith(path.join(root, "Recordings"))).toBe(
    true,
  );
});

test("only one recording can run at a time", async () => {
  const { service } = await setupRecordingService();
  await service.startRecording({
    url: "https://example.com/live.mp3",
    title: "One",
    id: "one",
  });

  let threw = false;
  try {
    await service.startRecording({
      url: "https://example.com/other.mp3",
      title: "Two",
      id: "two",
    });
  } catch (error) {
    threw = true;
    expect(String(error.message)).toContain("already in progress");
  }
  expect(threw).toBe(true);
  await service.stopRecording("user");
});

test("recording stops when the source stream changes", async () => {
  const { service } = await setupRecordingService();
  await service.startRecording({
    url: "https://example.com/live.mp3",
    title: "Station A",
    id: "station-a",
  });

  const same = await service.stopRecordingIfSourceChanged("station-a");
  expect(same).toBe(null);
  expect(service.isRecording()).toBe(true);

  const changed = await service.stopRecordingIfSourceChanged("station-b");
  expect(changed?.stoppedBy).toBe("track-change");
  expect(service.isRecording()).toBe(false);
});

test("recording max-duration cap stops capture", async () => {
  const { service } = await setupRecordingService();
  await service.startRecording(
    {
      url: "https://example.com/live.mp3",
      title: "Capped",
      id: "capped",
    },
    { maxMinutes: 0 },
  );

  // Drive the same stop path the cap timer uses.
  const result = await service.stopRecording("cap");
  expect(result?.stoppedBy).toBe("cap");
  expect(service.isRecording()).toBe(false);
});

test("recording cap timer fires stopRecording", async () => {
  const { service } = await setupRecordingService();
  const originalSetTimeout = globalThis.setTimeout;
  let scheduled = null;
  globalThis.setTimeout = (fn, ms) => {
    scheduled = { fn, ms };
    return originalSetTimeout(() => {}, 60_000);
  };

  try {
    await service.startRecording(
      {
        url: "https://example.com/live.mp3",
        title: "Timed",
        id: "timed",
      },
      { maxMinutes: 1 },
    );
    expect(scheduled?.ms).toBe(60_000);
    await scheduled.fn();
    await service.waitForRecordingEnd();
    expect(service.isRecording()).toBe(false);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});
