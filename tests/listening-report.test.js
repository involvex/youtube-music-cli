import { expect, test } from "bun:test";

test("buildListeningReport attaches genres radio live and rhythm", async () => {
  const { buildListeningReport } =
    await import("../source/services/stats/listening-report.ts");

  const entries = [
    {
      track: {
        videoId: "v1",
        title: "Song A",
        artists: [{ artistId: "fox", name: "Fox Stevenson" }],
        duration: 180,
      },
      playedAt: "2025-03-10T12:00:00.000Z",
    },
    {
      track: {
        videoId: "v1",
        title: "Song A",
        artists: [{ artistId: "fox", name: "Fox Stevenson" }],
        duration: 180,
      },
      playedAt: "2025-03-11T12:00:00.000Z",
    },
    {
      track: {
        videoId: "v2",
        title: "Song B",
        artists: [{ artistId: "lp", name: "Linkin Park" }],
        duration: 200,
      },
      playedAt: "2024-07-01T12:00:00.000Z",
    },
  ];

  const radioEntries = [
    {
      playedAt: "2025-03-10T13:00:00.000Z",
      station: {
        id: "swr3",
        name: "SWR3",
        streamUrl: "https://example.com/swr3",
        genre: "Rock 'n' Pop",
      },
    },
    {
      playedAt: "2025-03-11T13:00:00.000Z",
      station: {
        id: "swr3",
        name: "SWR3",
        streamUrl: "https://example.com/swr3",
        genre: "Rock 'n' Pop",
      },
    },
    {
      playedAt: "2025-03-12T13:00:00.000Z",
      station: {
        id: "lofi",
        name: "Lofi Girl",
        streamUrl: "https://example.com/lofi",
        source: "live-catalog",
        genre: "Lo-fi",
      },
    },
  ];

  const genreByArtist = new Map([
    ["fox stevenson", "drum and bass"],
    ["linkin park", "nu metal"],
  ]);

  const report = buildListeningReport({
    entries,
    radioEntries,
    genreByArtist,
  });

  expect(report.totalPlays).toBe(3);
  expect(report.topGenres[0]).toEqual({
    name: "drum and bass",
    playCount: 2,
  });
  expect(report.topRadioStations[0]?.station.id).toBe("swr3");
  expect(report.topRadioStations[0]?.tuneIns).toBe(2);
  expect(report.topLiveStreams[0]?.station.id).toBe("lofi");
  expect(report.peakMonth?.key).toBe("2025-03");
  expect(report.highlight?.includes("Fox Stevenson")).toBe(true);
});

test("filterHistoryByYear isolates calendar years", async () => {
  const { filterHistoryByYear, listHistoryYears } =
    await import("../source/services/stats/listening-report.ts");

  const entries = [
    {
      track: {
        videoId: "a",
        title: "A",
        artists: [{ artistId: "a", name: "A" }],
      },
      playedAt: "2024-01-01T00:00:00.000Z",
    },
    {
      track: {
        videoId: "b",
        title: "B",
        artists: [{ artistId: "b", name: "B" }],
      },
      playedAt: "2025-06-01T00:00:00.000Z",
    },
  ];

  expect(listHistoryYears(entries)).toEqual([2025, 2024]);
  expect(filterHistoryByYear(entries, 2025)).toHaveLength(1);
  expect(filterHistoryByYear(entries, "all")).toHaveLength(2);
});
