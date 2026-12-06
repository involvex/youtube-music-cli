import { describe, expect, test } from "bun:test";

import {
  computePlaylistStats,
  formatPlaylistStatsSummary,
} from "../source/utils/playlist-stats.ts";

describe("computePlaylistStats", () => {
  test("aggregates duration, artists, and history plays", () => {
    const playlist = {
      playlistId: "p1",
      name: "Test",
      tracks: [
        {
          videoId: "a",
          title: "A",
          artists: [{ artistId: "1", name: "Alice" }],
          duration: 180_000,
        },
        {
          videoId: "b",
          title: "B",
          artists: [{ artistId: "1", name: "Alice" }],
          duration: 120_000,
        },
      ],
    };

    const history = [
      {
        track: playlist.tracks[0],
        playedAt: new Date().toISOString(),
      },
      {
        track: { videoId: "z", title: "Z", artists: [] },
        playedAt: new Date().toISOString(),
      },
    ];

    const stats = computePlaylistStats(playlist, history);
    expect(stats.trackCount).toBe(2);
    expect(stats.totalDurationMs).toBe(300_000);
    expect(stats.historyPlays).toBe(1);
    expect(stats.topArtists[0]?.name).toBe("Alice");
    expect(stats.topArtists[0]?.trackCount).toBe(2);

    const summary = formatPlaylistStatsSummary(stats);
    expect(summary).toContain("2 tracks");
    expect(summary).toContain("plays in history");
  });
});
