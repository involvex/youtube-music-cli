import { describe, expect, test } from "bun:test";

import { parsePlayTargetsFromText } from "../source/utils/parse-play-targets.ts";

describe("parsePlayTargetsFromText", () => {
  test("parses ids and youtube urls", () => {
    const text = `
# comment
dQw4w9WgXcQ
https://www.youtube.com/watch?v=9bZkp7q19f0
https://music.youtube.com/watch?v=J---aiyznGQ
invalid line
`;
    expect(parsePlayTargetsFromText(text)).toEqual([
      "dQw4w9WgXcQ",
      "9bZkp7q19f0",
      "J---aiyznGQ",
    ]);
  });
});
