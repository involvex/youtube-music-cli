import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  getBackupService,
  resetBackupServiceForTests,
  validatePathTraversal,
} from "../source/services/config/backup.service.ts";
import {
  BACKUP_DIR_NAME,
  BACKUP_SCHEMA_VERSION,
  type BackupManifest,
  MANIFEST_FILE,
} from "../source/types/backup.types.ts";
import { CONFIG_DIR } from "../source/utils/constants.ts";
import { formatBytes } from "../source/utils/format.ts";
import { createMutex } from "../source/utils/lock.ts";

describe("BackupService utilities", () => {
  test("formatBytes formats bytes correctly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(1024 * 1024 * 1024)).toBe("1 GB");
  });

  test("createMutex provides mutual exclusion", async () => {
    const mutex = createMutex();
    const results: number[] = [];

    const release1 = await mutex();
    results.push(1);

    const promise2 = (async () => {
      const release = await mutex();
      results.push(2);
      release();
    })();

    release1();
    await promise2;
    const release3 = await mutex();
    results.push(3);
    release3();

    expect(results).toEqual([1, 2, 3]);
  });

  test("createMutex handles concurrent requests in order", async () => {
    const mutex = createMutex();
    const results: number[] = [];

    const promises = [
      (async () => {
        const release = await mutex();
        results.push(1);
        await new Promise(r => setTimeout(r, 10));
        release();
      })(),
      (async () => {
        const release = await mutex();
        results.push(2);
        release();
      })(),
      (async () => {
        const release = await mutex();
        results.push(3);
        release();
      })(),
    ];

    await Promise.all(promises);
    expect(results).toEqual([1, 2, 3]);
  });
});

describe("BackupService validation", () => {
  let backupService: ReturnType<typeof getBackupService>;

  beforeEach(() => {
    resetBackupServiceForTests();
    backupService = getBackupService();
  });

  afterEach(() => {
    resetBackupServiceForTests();
  });

  test("cleanBackups throws error for negative keepCount", async () => {
    await expect(backupService.cleanBackups({ keepCount: -1 })).rejects.toThrow(
      "keepCount must be non-negative",
    );
  });

  test("cleanBackups accepts keepCount of 0", async () => {
    // Should not throw
    await expect(
      backupService.cleanBackups({ keepCount: 0, dryRun: true }),
    ).resolves.toBeDefined();
  });

  test("cleanBackups accepts keepCount of 1", async () => {
    await expect(
      backupService.cleanBackups({ keepCount: 1, dryRun: true }),
    ).resolves.toBeDefined();
  });
});

describe("BackupService path traversal validation", () => {
  const TEST_CONFIG_DIR = path.join(
    tmpdir(),
    "ymc-backup-traversal-test",
    ".youtube-music-cli",
  );
  const CONTEXT = "test restore";

  test("allows paths within config directory", () => {
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(TEST_CONFIG_DIR, "config.json"),
        CONTEXT,
      ),
    ).not.toThrow();
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(TEST_CONFIG_DIR, "subdir", "file.json"),
        CONTEXT,
      ),
    ).not.toThrow();
  });

  test("allows config directory itself", () => {
    expect(() =>
      validatePathTraversal(TEST_CONFIG_DIR, TEST_CONFIG_DIR, CONTEXT),
    ).not.toThrow();
  });

  test("blocks parent directory traversal", () => {
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(TEST_CONFIG_DIR, "..", "config.json"),
        CONTEXT,
      ),
    ).toThrow("Path traversal attempt detected");
  });

  test("blocks absolute path outside config", () => {
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(tmpdir(), "ymc-backup-traversal-outside", "config.json"),
        CONTEXT,
      ),
    ).toThrow("Path traversal attempt detected");
  });

  test("blocks relative path traversal with multiple levels", () => {
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(TEST_CONFIG_DIR, "..", "..", "etc", "passwd"),
        CONTEXT,
      ),
    ).toThrow("Path traversal attempt detected");
  });

  test("blocks symlink-like traversal", () => {
    expect(() =>
      validatePathTraversal(
        TEST_CONFIG_DIR,
        path.join(TEST_CONFIG_DIR, "logs", "..", "..", "config.json"),
        CONTEXT,
      ),
    ).toThrow("Path traversal attempt detected");
  });
});

describe("BackupService restoreBackup path traversal", () => {
  beforeEach(() => {
    resetBackupServiceForTests();
  });

  afterEach(() => {
    resetBackupServiceForTests();
  });

  test("rejects backup with path traversal in manifest", async () => {
    const backupService = getBackupService();
    const suffix = `${process.pid}-${Date.now()}`;
    const backupName = `backup-traversal-test-${suffix}`;
    const probeName = `path-traversal-probe-${suffix}.txt`;
    const backupPath = path.join(CONFIG_DIR, BACKUP_DIR_NAME, backupName);
    const srcPayload = path.resolve(backupPath, "..", probeName);
    const escapedDest = path.resolve(CONFIG_DIR, "..", probeName);
    const payload = "path traversal probe";
    const manifest: BackupManifest = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      appVersion: "test",
      files: [
        {
          relativePath: `../${probeName}`,
          size: payload.length,
          isDirectory: false,
        },
      ],
      totalSize: payload.length,
      fileCount: 1,
    };

    try {
      await rm(escapedDest, { force: true });
      await mkdir(backupPath, { recursive: true });
      await writeFile(
        path.join(backupPath, MANIFEST_FILE),
        JSON.stringify(manifest, null, 2),
        "utf8",
      );
      await writeFile(srcPayload, payload, "utf8");

      // force skips the interactive prompt; dryRun returns before validation
      await expect(
        backupService.restoreBackup(backupName, { force: true }),
      ).rejects.toThrow("Path traversal attempt detected");
      expect(existsSync(escapedDest)).toBe(false);
    } finally {
      await rm(backupPath, { recursive: true, force: true });
      await rm(srcPayload, { force: true });
      await rm(escapedDest, { force: true });
    }
  });
});
