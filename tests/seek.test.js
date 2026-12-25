import { describe, expect, test } from "bun:test";

import { nextSeekPosition, SEEK_STEP_SECONDS } from "../source/utils/seek.ts";

describe("nextSeekPosition", () => {
  test("steps forward and backward by the default amount", () => {
    expect(nextSeekPosition(20, SEEK_STEP_SECONDS, 180)).toBe(30);
    expect(nextSeekPosition(20, -SEEK_STEP_SECONDS, 180)).toBe(10);
  });

  test("clamps to the start and end of the track", () => {
    expect(nextSeekPosition(4, -SEEK_STEP_SECONDS, 180)).toBe(0);
    expect(nextSeekPosition(175, SEEK_STEP_SECONDS, 180)).toBe(180);
  });

  test("clamps only at zero when duration is unknown", () => {
    expect(nextSeekPosition(4, -SEEK_STEP_SECONDS, 0)).toBe(0);
    expect(nextSeekPosition(20, SEEK_STEP_SECONDS, 0)).toBe(30);
  });
});
