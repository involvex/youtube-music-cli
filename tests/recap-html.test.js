import { expect, test } from "bun:test";

test("renderRecapHtml includes cover totals and year chips", async () => {
  const { buildRecapDecks, renderRecapHtml } =
    await import("../source/services/stats/recap-html.ts");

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
        videoId: "v2",
        title: "Song B",
        artists: [{ artistId: "lp", name: "Linkin Park" }],
        duration: 200,
      },
      playedAt: "2024-07-01T12:00:00.000Z",
    },
  ];

  const decks = buildRecapDecks({
    entries,
    genreByArtist: new Map([
      ["fox stevenson", "drum and bass"],
      ["linkin park", "nu metal"],
    ]),
  });

  expect(decks.map(deck => deck.id)).toEqual(["2025", "2024", "all"]);

  const html = renderRecapHtml({ decks, initialDeckId: "2025" });
  expect(html.includes("Your listening recap")).toBe(true);
  expect(html.includes('data-deck="2025"')).toBe(true);
  expect(html.includes('data-deck="2024"')).toBe(true);
  expect(html.includes('data-deck="all"')).toBe(true);
  expect(html.includes("Fox Stevenson")).toBe(true);
  expect(html.includes("drum and bass")).toBe(true);
  expect(html.includes("ymc recap")).toBe(true);
});
