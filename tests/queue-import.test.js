import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  loadPlayerState,
  setPlayerStateFilePathForTests,
} from "../source/services/player-state/player-state.service.ts";
import {
  listQueueSnapshots,
  loadQueueSnapshot,
  replacePersistedQueue,
  saveQueueSnapshot,
  setQueueSnapshotsPathForTests,
} from "../source/services/queue/queue-snapshot.service.ts";
import {
  parseQueueFile,
  parseQueueJson,
  parseQueueM3u8,
} from "../source/utils/queue-import.ts";

const tracks = [
  { videoId: "dQw4w9wgGcQ", title: "Never Gonna Give You Up", artists: [] },
  { videoId: "oHg5SJYRHA0", title: "Second", artists: [] },
];

afterEach(() => {
  setQueueSnapshotsPathForTests(null);
  setPlayerStateFilePathForTests(null);
});

describe("queue import parsers", () => {
  test("reads tracks from a JSON playlist object", () => {
    const parsed = parseQueueJson(
      JSON.stringify({ tracks: [{ videoId: "dQw4w9wgGcQ", title: "Song" }] }),
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.videoId).toBe("dQw4w9wgGcQ");
    expect(parsed[0]?.title).toBe("Song");
  });

  test("reads YouTube URLs from m3u8", () => {
    const parsed = parseQueueM3u8(`#EXTM3U
#EXTINF:-1,Never Gonna Give You Up
https://www.youtube.com/watch?v=dQw4w9wgGcQ
`);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.videoId).toBe("dQw4w9wgGcQ");
    expect(parsed[0]?.title).toBe("Never Gonna Give You Up");
  });

  test("detects format from the file path", () => {
    expect(
      parseQueueFile("queue.json", JSON.stringify({ queue: tracks })).map(
        track => track.videoId,
      ),
    ).toEqual(["dQw4w9wgGcQ", "oHg5SJYRHA0"]);
  });
});

describe("queue snapshots", () => {
  test("saves, lists, loads, and replaces the persisted queue", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ymc-queue-"));
    setQueueSnapshotsPathForTests(join(dir, "queue-snapshots.json"));
    setPlayerStateFilePathForTests(join(dir, "player-state.json"));

    await saveQueueSnapshot("evening", tracks);
    const listed = await listQueueSnapshots();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe("evening");

    const loaded = await loadQueueSnapshot("Evening");
    expect(loaded?.tracks.map(track => track.videoId)).toEqual([
      "dQw4w9wgGcQ",
      "oHg5SJYRHA0",
    ]);

    await replacePersistedQueue(loaded?.tracks ?? []);
    const state = await loadPlayerState();
    expect(state?.queue.map(track => track.videoId)).toEqual([
      "dQw4w9wgGcQ",
      "oHg5SJYRHA0",
    ]);
    expect(state?.currentTrack?.videoId).toBe("dQw4w9wgGcQ");
    expect(state?.queuePosition).toBe(0);
  });
});
