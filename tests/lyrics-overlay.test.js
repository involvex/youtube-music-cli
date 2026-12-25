import { describe, expect, test } from "bun:test";

import {
  closeLyricsOverlay,
  createLyricsOverlayState,
  currentLyricLines,
  toggleLyricsOverlay,
} from "../source/immersive/ui/lyrics-overlay.ts";

describe("immersive lyrics overlay", () => {
  test("toggles and closes overlay state", () => {
    const state = createLyricsOverlayState();
    expect(state.active).toBe(false);
    toggleLyricsOverlay(state);
    expect(state.active).toBe(true);
    closeLyricsOverlay(state);
    expect(state.active).toBe(false);
  });

  test("selects the current synced line from progress", () => {
    const lyrics = {
      synced: [
        { time: 0, text: "first" },
        { time: 10, text: "second" },
        { time: 20, text: "third" },
        { time: 30, text: "fourth" },
      ],
      plain: null,
    };

    const view = currentLyricLines(lyrics, 21, 1);
    expect(view.lines).toEqual(["second", "third", "fourth"]);
    expect(view.currentIndex).toBe(1);
  });

  test("falls back to plain lyrics when nothing is synced", () => {
    const view = currentLyricLines(
      { synced: null, plain: "one\ntwo\nthree" },
      12,
    );
    expect(view.lines).toEqual(["one", "two", "three"]);
    expect(view.currentIndex).toBe(-1);
  });
});
