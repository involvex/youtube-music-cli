import { expect, test } from "bun:test";

import {
  diffPlaylistMembership,
  diffPlaylistTracks,
  hasLocalMembershipChanges,
  hasMembershipConflict,
  normalizeYtmPlaylistId,
  trackVideoIds,
} from "../source/services/sync/sync.service.ts";

function track(videoId) {
  return {
    videoId,
    title: videoId,
    artists: [{ name: "Artist", id: "a1" }],
    duration: 180,
  };
}

test("sync: normalizeYtmPlaylistId extracts ID from YTM URL", () => {
  const ytmUrl =
    "https://music.youtube.com/playlist?list=VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP";
  const result = normalizeYtmPlaylistId(ytmUrl);
  expect(result).toBe("VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP");
});

test("sync: normalizeYtmPlaylistId extracts ID from YouTube URL with list param", () => {
  const ytUrl =
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrEnWoR732B-2mD3J2nJ5k9oG7qW8nXm";
  const result = normalizeYtmPlaylistId(ytUrl);
  expect(result).toBe("PLrEnWoR732B-2mD3J2nJ5k9oG7qW8nXm");
});

test("sync: normalizeYtmPlaylistId returns raw ID if already an ID", () => {
  const id = "VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP";
  const result = normalizeYtmPlaylistId(id);
  expect(result).toBe(id);
});

test("sync: normalizeYtmPlaylistId returns raw ID without VL prefix", () => {
  const id = "PLrEnWoR732B-2mD3J2nJ5k9oG7qW8nXm";
  const result = normalizeYtmPlaylistId(id);
  expect(result).toBe(id);
});

test("sync: normalizeYtmPlaylistId strips extra whitespace", () => {
  const id = "  VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP  ";
  const result = normalizeYtmPlaylistId(id);
  expect(result).toBe("VLPLm90DCMQmtlk26B3JPo9E1cJULsgeUNrP");
});

test("sync: normalizeYtmPlaylistId extracts from YouTube URL in different formats", () => {
  // YouTube URL with list param after v
  const url1 = "https://youtu.be/dQw4w9WgXcQ?list=PLtest123456789";
  expect(normalizeYtmPlaylistId(url1)).toBe("PLtest123456789");

  // YouTube URL with list param before v
  const url2 =
    "https://www.youtube.com/playlist?list=PLtest987654321&other=val";
  expect(normalizeYtmPlaylistId(url2)).toBe("PLtest987654321");
});

test("sync: diffPlaylistTracks treats a new playlist as all added", () => {
  const incoming = [track("a"), track("b"), track("c")];
  expect(diffPlaylistTracks([], incoming)).toEqual({
    added: 3,
    removed: 0,
    unchanged: 0,
  });
});

test("sync: diffPlaylistTracks reports unchanged when ids match", () => {
  const previous = [track("a"), track("b")];
  const incoming = [track("b"), track("a")];
  expect(diffPlaylistTracks(previous, incoming)).toEqual({
    added: 0,
    removed: 0,
    unchanged: 2,
  });
});

test("sync: diffPlaylistTracks reports added and removed tracks", () => {
  const previous = [track("a"), track("b"), track("c")];
  const incoming = [track("b"), track("d")];
  expect(diffPlaylistTracks(previous, incoming)).toEqual({
    added: 1,
    removed: 2,
    unchanged: 1,
  });
});

test("sync: diffPlaylistTracks ignores blank video ids", () => {
  const previous = [track("a"), { ...track(""), videoId: "" }];
  const incoming = [track("a"), track("b"), { ...track(""), videoId: "" }];
  expect(diffPlaylistTracks(previous, incoming)).toEqual({
    added: 1,
    removed: 0,
    unchanged: 1,
  });
});

test("sync: trackVideoIds dedupes and skips blanks", () => {
  expect(
    trackVideoIds([
      track("a"),
      track("a"),
      { ...track(""), videoId: "" },
      track("b"),
    ]),
  ).toEqual(["a", "b"]);
});

test("sync: diffPlaylistMembership reports only local adds/removes", () => {
  const baseline = ["a", "b", "c"];
  const local = ["a", "c", "d"];
  const remote = ["a", "b", "c"];
  expect(diffPlaylistMembership(baseline, local, remote)).toEqual({
    localAdds: ["d"],
    localRemoves: ["b"],
    remoteAdds: [],
    remoteRemoves: [],
  });
});

test("sync: diffPlaylistMembership reports only remote adds/removes", () => {
  const baseline = ["a", "b"];
  const local = ["a", "b"];
  const remote = ["a", "c"];
  expect(diffPlaylistMembership(baseline, local, remote)).toEqual({
    localAdds: [],
    localRemoves: [],
    remoteAdds: ["c"],
    remoteRemoves: ["b"],
  });
});

test("sync: diffPlaylistMembership reports both sides changing", () => {
  const baseline = ["a", "b", "c"];
  const local = ["a", "d"];
  const remote = ["a", "b", "e"];
  const diff = diffPlaylistMembership(baseline, local, remote);
  expect(diff).toEqual({
    localAdds: ["d"],
    localRemoves: ["b", "c"],
    remoteAdds: ["e"],
    remoteRemoves: ["c"],
  });
  expect(hasMembershipConflict(diff)).toBe(true);
  expect(hasLocalMembershipChanges(diff)).toBe(true);
});

test("sync: hasMembershipConflict is false when only one side changed", () => {
  const localOnly = diffPlaylistMembership(["a"], ["a", "b"], ["a"]);
  expect(hasMembershipConflict(localOnly)).toBe(false);
  expect(hasLocalMembershipChanges(localOnly)).toBe(true);

  const remoteOnly = diffPlaylistMembership(["a"], ["a"], ["a", "b"]);
  expect(hasMembershipConflict(remoteOnly)).toBe(false);
  expect(hasLocalMembershipChanges(remoteOnly)).toBe(false);
});

test("sync: hasMembershipConflict is false when nothing changed", () => {
  const diff = diffPlaylistMembership(["a", "b"], ["b", "a"], ["a", "b"]);
  expect(hasMembershipConflict(diff)).toBe(false);
  expect(hasLocalMembershipChanges(diff)).toBe(false);
});
