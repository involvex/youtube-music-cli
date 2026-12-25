import { describe, expect, test } from "bun:test";

import {
  getCachedAlbumArt,
  resetAlbumArtCacheForTests,
} from "../source/services/album-art/album-art.service.ts";
import {
  albumArtCacheKey,
  resolveAlbumArtUrl,
  shouldRenderAlbumArt,
  terminalSupportsAlbumArt,
} from "../source/utils/album-art.ts";

describe("album art helpers", () => {
  test("builds a YouTube thumbnail URL from a video id", () => {
    expect(resolveAlbumArtUrl("dQw4w9wgGcQ")).toBe(
      "https://img.youtube.com/vi/dQw4w9wgGcQ/hqdefault.jpg",
    );
    expect(resolveAlbumArtUrl("short")).toBe(null);
  });

  test("cache key is the trimmed video id", () => {
    expect(albumArtCacheKey("  dQw4w9wgGcQ  ")).toBe("dQw4w9wgGcQ");
    resetAlbumArtCacheForTests();
    expect(getCachedAlbumArt("dQw4w9wgGcQ")).toBe(null);
  });

  test("unsupported terminals skip render", () => {
    expect(
      terminalSupportsAlbumArt({
        isTTY: false,
        colorterm: "truecolor",
      }),
    ).toBe(false);
    expect(
      shouldRenderAlbumArt({
        enabled: true,
        videoId: "dQw4w9wgGcQ",
        env: { isTTY: false },
      }),
    ).toBe(false);
    expect(
      shouldRenderAlbumArt({
        enabled: false,
        videoId: "dQw4w9wgGcQ",
        env: { isTTY: true, colorterm: "truecolor" },
      }),
    ).toBe(false);
    expect(
      shouldRenderAlbumArt({
        enabled: true,
        videoId: "dQw4w9wgGcQ",
        env: { isTTY: true, colorterm: "truecolor" },
      }),
    ).toBe(true);
  });
});
