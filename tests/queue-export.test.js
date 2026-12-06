import { describe, expect, test } from "bun:test";

import {
  buildQueuePlaylistFromState,
  collectQueueTracksFromState,
} from "../source/utils/queue-from-state.ts";

describe("collectQueueTracksFromState", () => {
  test("returns slice from queue position", () => {
    const tracks = [
      { videoId: "a", title: "A", artists: [] },
      { videoId: "b", title: "B", artists: [] },
      { videoId: "c", title: "C", artists: [] },
    ];
    const state = {
      schemaVersion: 1,
      currentTrack: tracks[1],
      queue: tracks,
      queuePosition: 1,
      progress: 0,
      volume: 70,
      shuffle: false,
      repeat: "off",
      lastUpdated: new Date().toISOString(),
    };

    expect(collectQueueTracksFromState(state).map(t => t.videoId)).toEqual([
      "b",
      "c",
    ]);
  });

  test("falls back to current track when queue empty", () => {
    const track = { videoId: "solo", title: "Solo", artists: [] };
    const state = {
      schemaVersion: 1,
      currentTrack: track,
      queue: [],
      queuePosition: 0,
      progress: 0,
      volume: 70,
      shuffle: false,
      repeat: "off",
      lastUpdated: new Date().toISOString(),
    };

    expect(collectQueueTracksFromState(state)).toEqual([track]);
    expect(buildQueuePlaylistFromState(state)?.tracks).toEqual([track]);
  });
});
