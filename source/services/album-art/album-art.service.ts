import { spawn } from "node:child_process";

import {
  ALBUM_ART_HEIGHT,
  ALBUM_ART_WIDTH,
  type AlbumArtBitmap,
  albumArtCacheKey,
  resolveAlbumArtUrl,
} from "../../utils/album-art.ts";
import { logger } from "../logger/logger.service.ts";

const memoryCache = new Map<string, AlbumArtBitmap | null>();
const inflight = new Map<string, Promise<AlbumArtBitmap | null>>();

export function resetAlbumArtCacheForTests(): void {
  memoryCache.clear();
  inflight.clear();
}

export function getCachedAlbumArt(videoId: string): AlbumArtBitmap | null {
  return memoryCache.get(albumArtCacheKey(videoId)) ?? null;
}

export async function loadAlbumArt(
  videoId: string,
): Promise<AlbumArtBitmap | null> {
  const key = albumArtCacheKey(videoId);
  if (memoryCache.has(key)) {
    return memoryCache.get(key) ?? null;
  }
  const pending = inflight.get(key);
  if (pending) {
    return pending;
  }

  const task = fetchAndDecode(videoId)
    .then(bitmap => {
      memoryCache.set(key, bitmap);
      return bitmap;
    })
    .catch(error => {
      logger.debug("AlbumArtService", "Album art load failed", {
        videoId,
        error: error instanceof Error ? error.message : String(error),
      });
      memoryCache.set(key, null);
      return null;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, task);
  return task;
}

async function fetchAndDecode(videoId: string): Promise<AlbumArtBitmap | null> {
  const url = resolveAlbumArtUrl(videoId);
  if (!url) {
    return null;
  }

  const response = await fetch(url);
  if (!response.ok) {
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return null;
  }
  return decodeJpegToRgb(bytes, ALBUM_ART_WIDTH, ALBUM_ART_HEIGHT);
}

async function decodeJpegToRgb(
  bytes: Uint8Array,
  width: number,
  height: number,
): Promise<AlbumArtBitmap | null> {
  const rgb = await runFfmpegDecode(bytes, width, height);
  if (!rgb || rgb.length < width * height * 3) {
    return null;
  }
  return { width, height, rgb };
}

function runFfmpegDecode(
  bytes: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  return new Promise(resolve => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vf",
        `scale=${width}:${height}:flags=lanczos`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "ignore"] },
    );

    const chunks: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.on("error", () => resolve(null));
    child.on("close", code => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });
    child.stdin?.end(Buffer.from(bytes));
  });
}
