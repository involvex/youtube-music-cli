import { expect, test } from "bun:test";

import {
  diffPlaylistMembership,
  diffPlaylistTracks,
  findPlaylistById,
  findPlaylistsByName,
  hasLocalMembershipChanges,
  hasMembershipConflict,
  normalizeYtmPlaylistId,
  playlistIdsMatch,
  resolveSyncPlaylistArg,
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

function playlist(playlistId, name = playlistId) {
  return {
    playlistId,
    name,
    tracks: [track("t1")],
  };
}

test("sync: playlistIdsMatch folds VL prefix", () => {
  expect(playlistIdsMatch("VLPLabc", "PLabc")).toBe(true);
  expect(playlistIdsMatch("PLabc", "VLPLabc")).toBe(true);
  expect(playlistIdsMatch("PLabc", "PLabc")).toBe(true);
  expect(playlistIdsMatch("PLabc", "PLxyz")).toBe(false);
});

test("sync: findPlaylistById matches VL variants", () => {
  const playlists = [playlist("VLPLrecap2026", "2026 Recap")];
  expect(findPlaylistById(playlists, "PLrecap2026")?.name).toBe("2026 Recap");
  expect(findPlaylistById(playlists, "missing")).toBeUndefined();
});

test("sync: findPlaylistsByName is case-insensitive exact match", () => {
  const playlists = [
    playlist("1", "2026 Recap"),
    playlist("2", "2026 recap"),
    playlist("3", "Other"),
  ];
  expect(
    findPlaylistsByName(playlists, "2026 Recap").map(p => p.playlistId),
  ).toEqual(["1", "2"]);
  expect(
    findPlaylistsByName(playlists, "  other ").map(p => p.playlistId),
  ).toEqual(["3"]);
  expect(findPlaylistsByName(playlists, "")).toEqual([]);
});

test("sync: resolveSyncPlaylistArg maps list index to saved id", () => {
  const playlists = [
    playlist("id-a", "A"),
    playlist("id-b", "B"),
    playlist("1771417436441", "Timestamp"),
  ];
  expect(resolveSyncPlaylistArg("1", playlists)).toEqual({
    playlistId: "id-a",
    fromIndex: true,
  });
  expect(resolveSyncPlaylistArg("2", playlists)).toEqual({
    playlistId: "id-b",
    fromIndex: true,
  });
  // Out of range short number stays a raw id (not an index)
  expect(resolveSyncPlaylistArg("9", playlists)).toEqual({
    playlistId: "9",
    fromIndex: false,
  });
  // Timestamp-style ids are never treated as list indexes
  expect(resolveSyncPlaylistArg("1771417436441", playlists)).toEqual({
    playlistId: "1771417436441",
    fromIndex: false,
  });
  expect(
    resolveSyncPlaylistArg(
      "https://music.youtube.com/playlist?list=VLPLxyz",
      playlists,
    ),
  ).toEqual({
    playlistId: "VLPLxyz",
    fromIndex: false,
  });
});
