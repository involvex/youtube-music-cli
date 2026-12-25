import type {
  LyricLine,
  Lyrics,
} from "../../services/lyrics/lyrics.service.ts";
import { getLyricsService } from "../../services/lyrics/lyrics.service.ts";

function currentLineIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) {
    return -1;
  }
  let index = 0;
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i]?.time ?? 0) <= currentTime) {
      index = i;
    } else {
      break;
    }
  }
  return index;
}

export interface LyricsOverlayState {
  active: boolean;
  loading: boolean;
  error: string | null;
  videoId: string | null;
  lyrics: Lyrics | null;
}

export function createLyricsOverlayState(): LyricsOverlayState {
  return {
    active: false,
    loading: false,
    error: null,
    videoId: null,
    lyrics: null,
  };
}

export function toggleLyricsOverlay(state: LyricsOverlayState): void {
  state.active = !state.active;
}

export function closeLyricsOverlay(state: LyricsOverlayState): void {
  state.active = false;
}

export function currentLyricLines(
  lyrics: Lyrics | null,
  progress: number,
  context = 2,
): { lines: string[]; currentIndex: number } {
  if (!lyrics) {
    return { lines: [], currentIndex: -1 };
  }

  if (lyrics.synced && lyrics.synced.length > 0) {
    const index = currentLineIndex(lyrics.synced, progress);
    const start = Math.max(0, index - context);
    const end = Math.min(lyrics.synced.length, index + context + 1);
    return {
      lines: lyrics.synced
        .slice(start, end)
        .map((line: LyricLine) => line.text),
      currentIndex: index - start,
    };
  }

  if (lyrics.plain) {
    return {
      lines: lyrics.plain.split(/\r?\n/).filter(Boolean).slice(0, 8),
      currentIndex: -1,
    };
  }

  return { lines: [], currentIndex: -1 };
}

export async function loadLyricsForTrack(
  state: LyricsOverlayState,
  track: { videoId: string; title: string; artists?: Array<{ name: string }> },
  duration?: number,
): Promise<void> {
  if (state.videoId === track.videoId && (state.lyrics || state.error)) {
    return;
  }

  state.videoId = track.videoId;
  state.loading = true;
  state.error = null;
  state.lyrics = null;

  try {
    const artist = track.artists?.map(entry => entry.name).join(", ") ?? "";
    const lyrics = await getLyricsService().getLyrics(
      track.title,
      artist,
      duration,
    );
    if (state.videoId !== track.videoId) {
      return;
    }
    state.lyrics = lyrics;
    if (!lyrics) {
      state.error = "No lyrics found";
    }
  } catch (error) {
    if (state.videoId !== track.videoId) {
      return;
    }
    state.error =
      error instanceof Error ? error.message : "Lyrics lookup failed";
  } finally {
    if (state.videoId === track.videoId) {
      state.loading = false;
    }
  }
}
