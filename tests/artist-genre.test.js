import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("weightGenresByArtists rolls play counts into primary genres", async () => {
  const {
    seedArtistGenreCacheForTests,
    weightGenresByArtists,
    getArtistGenreMap,
    resetArtistGenreCacheForTests,
  } = await import("../source/services/stats/artist-genre.service.ts");

  resetArtistGenreCacheForTests();
  seedArtistGenreCacheForTests({
    "fox stevenson": "drum and bass",
    "linkin park": "nu metal",
    architects: "metalcore",
  });

  const genres = weightGenresByArtists(
    [
      { name: "Fox Stevenson", playCount: 158, uniqueTracks: 20 },
      { name: "Linkin Park", playCount: 145, uniqueTracks: 18 },
      { name: "Architects", playCount: 38, uniqueTracks: 5 },
      { name: "Unknown Band", playCount: 99, uniqueTracks: 3 },
    ],
    await getArtistGenreMap(),
    5,
  );

  expect(genres[0]).toEqual({ name: "drum and bass", playCount: 158 });
  expect(genres[1]).toEqual({ name: "nu metal", playCount: 145 });
  expect(genres.find(item => item.name === "metalcore")?.playCount).toBe(38);
  expect(genres.some(item => item.playCount === 99)).toBe(false);
});

test("ensureArtistGenres caches MusicBrainz results and misses", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ymc-genre-"));
  const {
    ensureArtistGenres,
    getArtistGenreMap,
    normalizeArtistName,
    resetArtistGenreCacheForTests,
    setArtistGenreCachePathForTests,
    setArtistGenreFetchForTests,
  } = await import("../source/services/stats/artist-genre.service.ts");

  resetArtistGenreCacheForTests();
  setArtistGenreCachePathForTests(join(dir, "artist-genres.json"));

  const calls = [];
  setArtistGenreFetchForTests(async url => {
    calls.push(url);
    if (url.includes("/artist/?query=")) {
      if (decodeURIComponent(url).includes('artist:"Fox Stevenson"')) {
        return {
          ok: true,
          json: async () => ({ artists: [{ id: "mbid-1" }] }),
        };
      }
      return {
        ok: true,
        json: async () => ({ artists: [] }),
      };
    }
    if (url.includes("/artist/mbid-1")) {
      return {
        ok: true,
        json: async () => ({
          genres: [
            { name: "drum and bass", count: 12 },
            { name: "electronic", count: 3 },
          ],
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });

  const map = await ensureArtistGenres(["Fox Stevenson", "Missing Act"]);
  expect(map.get(normalizeArtistName("Fox Stevenson"))).toBe("drum and bass");
  expect(map.has(normalizeArtistName("Missing Act"))).toBe(true);
  expect(map.get(normalizeArtistName("Missing Act"))).toBe(null);

  const before = calls.length;
  await ensureArtistGenres(["Fox Stevenson"]);
  expect(calls.length).toBe(before);

  const reloaded = await getArtistGenreMap();
  expect(reloaded.get(normalizeArtistName("Fox Stevenson"))).toBe(
    "drum and bass",
  );

  setArtistGenreFetchForTests(null);
  setArtistGenreCachePathForTests(null);
  resetArtistGenreCacheForTests();
  rmSync(dir, { recursive: true, force: true });
});
