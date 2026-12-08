import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const teardowns = [];
afterEach(() => {
  while (teardowns.length) {
    const fn = teardowns.pop();
    fn();
  }
});

test("config: set + flush persists playlists to disk", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ymc-config-flush-"));
  const configPath = path.join(dir, "config.json");
  teardowns.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const {
    getConfigService,
    setConfigPathForTests,
    resetConfigServiceForTests,
  } = await import("../source/services/config/config.service.ts");

  setConfigPathForTests(configPath);
  teardowns.push(() => {
    setConfigPathForTests(null);
    resetConfigServiceForTests();
  });

  const config = getConfigService();
  const playlist = {
    playlistId: "LRYRap3grdvNNwwWdBF4wDtAnVFtgSSeXMe6Q",
    name: "2026 Recap",
    tracks: [
      {
        videoId: "abc123",
        title: "Track One",
        artists: [{ artistId: "a1", name: "Artist" }],
      },
    ],
  };

  config.set("playlists", [playlist]);
  await config.flush();

  const raw = JSON.parse(readFileSync(configPath, "utf8"));
  expect(raw.playlists).toHaveLength(1);
  expect(raw.playlists[0].name).toBe("2026 Recap");
  expect(raw.playlists[0].playlistId).toBe(
    "LRYRap3grdvNNwwWdBF4wDtAnVFtgSSeXMe6Q",
  );

  resetConfigServiceForTests();
  const reloaded = getConfigService();
  expect(reloaded.get("playlists")[0]?.name).toBe("2026 Recap");
});

test("config: flush rejects when the latest save failed", async () => {
  const {
    getConfigService,
    setConfigPathForTests,
    resetConfigServiceForTests,
  } = await import("../source/services/config/config.service.ts");

  // Point at a path whose parent cannot be created as a directory write target
  // on Windows/Unix: use a file path where mkdir of the parent will fail.
  const blockedParent = path.join(tmpdir(), `ymc-blocked-${Date.now()}.txt`);
  const { writeFileSync, unlinkSync } = await import("node:fs");
  writeFileSync(blockedParent, "not-a-dir");
  const configPath = path.join(blockedParent, "config.json");

  teardowns.push(() => {
    setConfigPathForTests(null);
    resetConfigServiceForTests();
    try {
      unlinkSync(blockedParent);
    } catch {
      // ignore
    }
  });

  setConfigPathForTests(configPath);
  const config = getConfigService();
  config.set("volume", 42);

  await expect(config.flush()).rejects.toBeInstanceOf(Error);
});
