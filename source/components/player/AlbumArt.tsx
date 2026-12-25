import { Box, Text } from "ink";
import { useEffect, useState } from "react";

import {
  getCachedAlbumArt,
  loadAlbumArt,
} from "../../services/album-art/album-art.service.ts";
import { getConfigService } from "../../services/config/config.service.ts";
import {
  type AlbumArtBitmap,
  bitmapToHalfBlocks,
  rgbToHex,
  shouldRenderAlbumArt,
} from "../../utils/album-art.ts";

export default function AlbumArt({ videoId }: { videoId: string }) {
  const enabled = getConfigService().get("showAlbumArt") ?? true;
  const canRender = shouldRenderAlbumArt({ enabled, videoId });
  const [loaded, setLoaded] = useState<{
    videoId: string;
    bitmap: AlbumArtBitmap | null;
  } | null>(null);

  useEffect(() => {
    if (!canRender) {
      return;
    }

    let cancelled = false;
    void loadAlbumArt(videoId).then(next => {
      if (!cancelled) {
        setLoaded({ videoId, bitmap: next });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [canRender, videoId]);

  const bitmap = !canRender
    ? null
    : loaded?.videoId === videoId
      ? loaded.bitmap
      : getCachedAlbumArt(videoId);

  if (!canRender || !bitmap) {
    return null;
  }

  const rows = bitmapToHalfBlocks(bitmap);
  return (
    <Box
      flexDirection="column"
      marginRight={1}
    >
      {rows.map((row, rowIndex) => (
        <Text key={`art-${videoId}-${rowIndex}`}>
          {row.map((cell, cellIndex) => (
            <Text
              key={`art-${videoId}-${rowIndex}-${cellIndex}`}
              color={rgbToHex(cell.fg)}
              backgroundColor={rgbToHex(cell.bg)}
            >
              {cell.char}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  );
}
