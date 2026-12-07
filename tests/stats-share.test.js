import { expect, test } from "bun:test";

test("formatStatsShareCard includes totals and GitHub URL", async () => {
  const { formatStatsShareCard } =
    await import("../source/services/stats/stats-share.ts");

  const card = formatStatsShareCard({
    totalPlays: 1234,
    totalListeningMinutes: 42 * 60,
    uniqueTracks: 89,
    uniqueArtists: 40,
    topTracks: [
      {
        track: {
          videoId: "a",
          title: "Song A",
          artists: [{ name: "Artist X", artistId: "x" }],
          duration: 180,
        },
        playCount: 42,
        totalDurationSeconds: 180 * 42,
      },
    ],
    topArtists: [{ name: "Artist X", playCount: 120, uniqueTracks: 10 }],
    listeningByDay: [],
    currentStreak: 5,
    longestStreak: 12,
    firstPlayDate: "2026-01-01",
    averageDailyMinutes: 60,
    topGenres: [],
    topRadioStations: [],
    topLiveStreams: [],
    peakMonth: null,
    busiestWeekday: null,
    highlight: null,
  });

  expect(card.includes(`Total plays: ${Number(1234).toLocaleString()}`)).toBe(
    true,
  );
  expect(card.includes("Listening time: ~42h")).toBe(true);
  expect(card.includes("Song A — Artist X (42)")).toBe(true);
  expect(card.includes("Artist X (120)")).toBe(true);

  const lines = card.split("\n");
  expect(lines).toContain(
    "Get your stats with youtube-music-cli — https://github.com/involvex/youtube-music-cli",
  );

  expect(card.includes("youtube-musicc")).toBe(false);
  expect(card.includes("Top genres:")).toBe(false);
  expect(card.includes("Radio channels:")).toBe(false);
});

test("formatStatsShareCard includes genres and radio when present", async () => {
  const { formatStatsShareCard } =
    await import("../source/services/stats/stats-share.ts");

  const card = formatStatsShareCard({
    totalPlays: 10,
    totalListeningMinutes: 40,
    uniqueTracks: 3,
    uniqueArtists: 2,
    topTracks: [],
    topArtists: [],
    listeningByDay: [],
    currentStreak: 1,
    longestStreak: 1,
    firstPlayDate: "2026-01-01",
    averageDailyMinutes: 40,
    topGenres: [{ name: "drum and bass", playCount: 80 }],
    topRadioStations: [
      {
        station: {
          id: "swr3",
          name: "SWR3",
          streamUrl: "https://example.com/swr3",
          genre: "Rock 'n' Pop",
        },
        tuneIns: 4,
      },
    ],
    topLiveStreams: [
      {
        station: {
          id: "lofi",
          name: "Lofi Girl",
          streamUrl: "https://example.com/lofi",
          source: "live-catalog",
          genre: "Lo-fi",
        },
        tuneIns: 2,
      },
    ],
    peakMonth: null,
    busiestWeekday: null,
    highlight: null,
  });

  expect(card.includes("Top genres:")).toBe(true);
  expect(card.includes("1. drum and bass (80)")).toBe(true);
  expect(card.includes("Radio channels:")).toBe(true);
  expect(card.includes("1. SWR3 · Rock 'n' Pop (4)")).toBe(true);
  expect(card.includes("Live streams:")).toBe(true);
  expect(card.includes("1. Lofi Girl · Lo-fi (2)")).toBe(true);
});

test(
  "Windows clipboard round-trip keeps unicode separators",
  {
    timeout: 30_000,
  },
  async () => {
    if (process.platform !== "win32") {
      return;
    }

    const { copyTextToClipboard, readTextFromClipboard } =
      await import("../source/services/stats/stats-share.ts");

    const previous = await readTextFromClipboard();
    const sentinel = `ymc-clipboard-test · dash — ${Date.now()}`;

    try {
      const copied = await copyTextToClipboard(sentinel);
      expect(copied).toBe(true);
      const roundTrip = await readTextFromClipboard();
      expect(roundTrip?.includes(sentinel)).toBe(true);
    } finally {
      if (previous !== null) {
        await copyTextToClipboard(previous);
      }
    }
  },
);
