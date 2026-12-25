import { describe, expect, test } from "bun:test";

import {
  isWindowsMediaKeysSupported,
  mapMediaHotkeyId,
  startWindowsMediaKeys,
} from "../source/services/player/media-keys.service.ts";

describe("Windows media keys", () => {
  test("platform guard is Windows-only", () => {
    expect(isWindowsMediaKeysSupported("win32")).toBe(true);
    expect(isWindowsMediaKeysSupported("linux")).toBe(false);
    expect(isWindowsMediaKeysSupported("darwin")).toBe(false);
  });

  test("maps hotkey ids to playback actions", () => {
    expect(mapMediaHotkeyId(1)).toBe("playpause");
    expect(mapMediaHotkeyId(2)).toBe("next");
    expect(mapMediaHotkeyId(3)).toBe("previous");
    expect(mapMediaHotkeyId(99)).toBe(null);
  });

  test("start is a no-op on non-Windows", () => {
    if (process.platform === "win32") {
      expect(isWindowsMediaKeysSupported()).toBe(true);
      return;
    }
    expect(
      startWindowsMediaKeys({
        onTogglePlay: () => {},
        onNext: () => {},
        onPrevious: () => {},
      }),
    ).toBe(false);
  });
});
