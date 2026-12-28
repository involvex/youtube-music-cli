import { describe, expect, test } from "bun:test";

import { parseDownloadTargetsFromText } from "../source/utils/parse-download-targets.ts";

describe("parseDownloadTargetsFromText", () => {
  test("keeps ids, urls, and playlist ids while skipping comments", () => {
    const text = `
# comment
dQw4w9WgXcQ
https://music.youtube.com/watch?v=J---aiyznGQ
VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP

dQw4w9WgXcQ
`;
    expect(parseDownloadTargetsFromText(text)).toEqual([
      "dQw4w9WgXcQ",
      "https://music.youtube.com/watch?v=J---aiyznGQ",
      "VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP",
    ]);
  });

  test("returns an empty list when stdin has no targets", () => {
    expect(parseDownloadTargetsFromText("\n# only comments\n")).toEqual([]);
  });
});
