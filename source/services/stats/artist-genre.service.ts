import { existsSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { TopArtist, TopGenre } from "../../types/stats.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import { formatError } from "../../utils/error.ts";
import { logger } from "../logger/logger.service.ts";

const GENRE_CACHE_FILE = join(CONFIG_DIR, "artist-genres.json");
const SCHEMA_VERSION = 1;
const MUSICBRAINZ_BASE = "https://musicbrainz.org/ws/2";
const USER_AGENT =
  "youtube-music-cli/0.3.18 (https://github.com/involvex/youtube-music-cli)";
const REQUEST_GAP_MS = 1100;
const LOOKUP_LIMIT = 20;

type GenreCacheEntry = {
  genre: string | null;
  fetchedAt: string;
};

type GenreCacheFile = {
  schemaVersion: number;
  artists: Record<string, GenreCacheEntry>;
  lastUpdated: string;
};

let cachePathOverride: string | null = null;
let cacheLoaded = false;
let artistCache: Record<string, GenreCacheEntry> = {};
let lastRequestAt = 0;
let fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis);
let rateLimitEnabled = true;

export function setArtistGenreCachePathForTests(path: string | null): void {
  cachePathOverride = path;
}

export function resetArtistGenreCacheForTests(): void {
  cacheLoaded = false;
  artistCache = {};
  lastRequestAt = 0;
  rateLimitEnabled = true;
}

export function setArtistGenreFetchForTests(next: typeof fetch | null): void {
  fetchImpl = next ?? globalThis.fetch.bind(globalThis);
  rateLimitEnabled = next === null;
}

function getCachePath(): string {
  return cachePathOverride ?? GENRE_CACHE_FILE;
}

export function normalizeArtistName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

async function loadCache(): Promise<void> {
  if (cacheLoaded) {
    return;
  }

  cacheLoaded = true;
  const path = getCachePath();
  if (!existsSync(path)) {
    artistCache = {};
    return;
  }

  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as GenreCacheFile;
    if (raw.schemaVersion !== SCHEMA_VERSION || !raw.artists) {
      artistCache = {};
      return;
    }
    artistCache = raw.artists;
  } catch (error) {
    logger.warn("ArtistGenre", "Failed to read genre cache", {
      error: formatError(error),
    });
    artistCache = {};
  }
}

async function saveCache(): Promise<void> {
  const path = getCachePath();
  const dir = join(path, "..");
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }

  const payload: GenreCacheFile = {
    schemaVersion: SCHEMA_VERSION,
    artists: artistCache,
    lastUpdated: new Date().toISOString(),
  };

  const tempFile = `${path}.tmp.${process.pid}`;
  try {
    await writeFile(tempFile, JSON.stringify(payload, null, 2), "utf8");
    if (process.platform === "win32" && existsSync(path)) {
      await unlink(path);
    }
    await rename(tempFile, path);
  } catch (error) {
    try {
      if (existsSync(tempFile)) {
        await unlink(tempFile);
      }
    } catch {
      // ignore cleanup
    }
    logger.warn("ArtistGenre", "Failed to write genre cache", {
      error: formatError(error),
    });
  }
}

export async function getArtistGenreMap(): Promise<Map<string, string | null>> {
  await loadCache();
  return new Map(
    Object.entries(artistCache).map(([key, entry]) => [key, entry.genre]),
  );
}

async function waitForRateLimit(): Promise<void> {
  if (!rateLimitEnabled) {
    return;
  }
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < REQUEST_GAP_MS) {
    await new Promise(resolve => setTimeout(resolve, REQUEST_GAP_MS - elapsed));
  }
  lastRequestAt = Date.now();
}

async function musicBrainzGet(url: string): Promise<unknown | null> {
  await waitForRateLimit();
  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
    });
    if (!response.ok) {
      logger.debug("ArtistGenre", "MusicBrainz request failed", {
        status: response.status,
        url,
      });
      return null;
    }
    return (await response.json()) as unknown;
  } catch (error) {
    logger.debug("ArtistGenre", "MusicBrainz request error", {
      error: formatError(error),
      url,
    });
    return null;
  }
}

function pickPrimaryGenre(genres: unknown): string | null {
  if (!Array.isArray(genres) || genres.length === 0) {
    return null;
  }

  let bestName: string | null = null;
  let bestCount = -1;
  for (const item of genres) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const row = item as { name?: unknown; count?: unknown };
    if (typeof row.name !== "string" || row.name.trim().length === 0) {
      continue;
    }
    const count = typeof row.count === "number" ? row.count : 0;
    if (count > bestCount) {
      bestCount = count;
      bestName = row.name.trim();
    }
  }

  return bestName;
}

async function lookupArtistGenre(artistName: string): Promise<string | null> {
  const query = encodeURIComponent(`artist:"${artistName}"`);
  const searchUrl = `${MUSICBRAINZ_BASE}/artist/?query=${query}&fmt=json&limit=1`;
  const search = await musicBrainzGet(searchUrl);
  if (!search || typeof search !== "object") {
    return null;
  }

  const artists = (search as { artists?: unknown }).artists;
  if (!Array.isArray(artists) || artists.length === 0) {
    return null;
  }

  const first = artists[0] as { id?: unknown };
  if (typeof first.id !== "string" || first.id.length === 0) {
    return null;
  }

  const detailUrl = `${MUSICBRAINZ_BASE}/artist/${first.id}?inc=genres&fmt=json`;
  const detail = await musicBrainzGet(detailUrl);
  if (!detail || typeof detail !== "object") {
    return null;
  }

  return pickPrimaryGenre((detail as { genres?: unknown }).genres);
}

export async function ensureArtistGenres(
  artistNames: string[],
): Promise<Map<string, string | null>> {
  await loadCache();

  const unique = [
    ...new Set(
      artistNames
        .map(name => name.trim())
        .filter(name => name.length > 0 && name !== "Unknown"),
    ),
  ].slice(0, LOOKUP_LIMIT);

  let changed = false;
  for (const name of unique) {
    const key = normalizeArtistName(name);
    if (Object.hasOwn(artistCache, key)) {
      continue;
    }

    const genre = await lookupArtistGenre(name);
    artistCache[key] = {
      genre,
      fetchedAt: new Date().toISOString(),
    };
    changed = true;
  }

  if (changed) {
    await saveCache();
  }

  return getArtistGenreMap();
}

export function weightGenresByArtists(
  artists: TopArtist[],
  genreByArtist: Map<string, string | null>,
  limit: number = 5,
): TopGenre[] {
  const counts = new Map<string, number>();

  for (const artist of artists) {
    const key = normalizeArtistName(artist.name);
    const genre = genreByArtist.get(key);
    if (!genre) {
      continue;
    }
    counts.set(genre, (counts.get(genre) ?? 0) + artist.playCount);
  }

  return [...counts.entries()]
    .map(([name, playCount]) => ({ name, playCount }))
    .sort((a, b) => b.playCount - a.playCount)
    .slice(0, limit);
}

export function seedArtistGenreCacheForTests(
  entries: Record<string, string | null>,
): void {
  cacheLoaded = true;
  artistCache = Object.fromEntries(
    Object.entries(entries).map(([name, genre]) => [
      normalizeArtistName(name),
      { genre, fetchedAt: new Date().toISOString() },
    ]),
  );
}
