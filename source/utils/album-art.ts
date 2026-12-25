export const ALBUM_ART_WIDTH = 16;
export const ALBUM_ART_HEIGHT = 16;

export function resolveAlbumArtUrl(videoId: string): string | null {
  const id = videoId.trim();
  if (!/^[\w-]{11}$/.test(id)) {
    return null;
  }
  return `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
}

export function albumArtCacheKey(videoId: string): string {
  return videoId.trim();
}

export interface AlbumArtEnv {
  isTTY?: boolean;
  colorterm?: string;
  term?: string;
  termProgram?: string;
  wtSession?: string;
  platform?: string;
}

export function terminalSupportsAlbumArt(env: AlbumArtEnv = {}): boolean {
  const isTTY = env.isTTY ?? Boolean(process.stdout.isTTY);
  if (!isTTY) {
    return false;
  }

  const colorterm = (
    env.colorterm ??
    process.env["COLORTERM"] ??
    ""
  ).toLowerCase();
  if (colorterm === "truecolor" || colorterm === "24bit") {
    return true;
  }

  if (env.wtSession ?? process.env["WT_SESSION"]) {
    return true;
  }

  const term = (env.term ?? process.env["TERM"] ?? "").toLowerCase();
  if (
    term.includes("kitty") ||
    term.includes("direct") ||
    term.includes("256color")
  ) {
    return true;
  }

  if (env.termProgram ?? process.env["TERM_PROGRAM"]) {
    return true;
  }

  const platform = env.platform ?? process.platform;
  return platform === "win32";
}

export function shouldRenderAlbumArt(options: {
  enabled: boolean;
  videoId?: string | null;
  env?: AlbumArtEnv;
}): boolean {
  if (!options.enabled) {
    return false;
  }
  if (!options.videoId || !resolveAlbumArtUrl(options.videoId)) {
    return false;
  }
  return terminalSupportsAlbumArt(options.env);
}

export interface AlbumArtBitmap {
  width: number;
  height: number;
  rgb: Uint8Array;
}

export function bitmapToHalfBlocks(bitmap: AlbumArtBitmap): Array<
  Array<{
    char: string;
    fg: [number, number, number];
    bg: [number, number, number];
  }>
> {
  const rows: Array<
    Array<{
      char: string;
      fg: [number, number, number];
      bg: [number, number, number];
    }>
  > = [];
  const width = bitmap.width;
  const height = bitmap.height - (bitmap.height % 2);

  for (let y = 0; y < height; y += 2) {
    const row: Array<{
      char: string;
      fg: [number, number, number];
      bg: [number, number, number];
    }> = [];
    for (let x = 0; x < width; x++) {
      row.push({
        char: "▀",
        fg: readRgb(bitmap, x, y),
        bg: readRgb(bitmap, x, y + 1),
      });
    }
    rows.push(row);
  }

  return rows;
}

function readRgb(
  bitmap: AlbumArtBitmap,
  x: number,
  y: number,
): [number, number, number] {
  const index = (y * bitmap.width + x) * 3;
  return [
    bitmap.rgb[index] ?? 0,
    bitmap.rgb[index + 1] ?? 0,
    bitmap.rgb[index + 2] ?? 0,
  ];
}

export function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map(channel => channel.toString(16).padStart(2, "0")).join("")}`;
}
