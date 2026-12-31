import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildFfmpegConvertArgs,
  buildOggCoverPictureBase64,
} from "../source/services/download/download.service.ts";
import { filterWebRemoteConfig } from "../source/services/web/web-config-policy.ts";
import {
  DEFAULT_DOWNLOAD_FORMAT,
  DOWNLOAD_FORMATS,
  isDownloadFormat,
  normalizeDownloadFormat,
} from "../source/types/config.types.ts";
import {
  getDownloadFormatExtension,
  orderedDownloadFormats,
} from "../source/utils/download-path.ts";
import {
  getLegacyTrackDestinationPath,
  getTrackDestinationPath,
  loadDownloadsIndex,
  resolveLocalTrackPath,
  upsertDownloadsIndexEntry,
} from "../source/utils/local-track.ts";

const __fileTeardowns = [];
afterEach(() => {
  while (__fileTeardowns.length) {
    const fn = __fileTeardowns.pop();
    fn();
  }
});

function makeTempDir(prefix) {
  const target = path.join(
    os.tmpdir(),
    `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(target, { recursive: true });
  __fileTeardowns.push(() => {
    if (existsSync(target)) {
      rmSync(target, { recursive: true, force: true });
    }
  });
  return target;
}

const sampleTrack = {
  videoId: "abc123XYZ01",
  title: "Test Song",
  artists: [{ name: "Test Artist", id: "artist1" }],
  album: { name: "Test Album", id: "album1" },
};

const metadataArgs = [
  "-metadata",
  "title=Test Song",
  "-metadata",
  "artist=Test Artist",
  "-metadata",
  "album=Test Album",
];

function convertArgs(overrides = {}) {
  return buildFfmpegConvertArgs({
    format: "mp3",
    sourcePath: "/tmp/in.source",
    destinationPath: "/tmp/out.mp3",
    metadataArgs,
    ...overrides,
  });
}

test("download formats: canonical list keeps mp3 as the unchanged default", () => {
  expect([...DOWNLOAD_FORMATS]).toEqual(["mp3", "m4a", "flac", "ogg"]);
  expect(DEFAULT_DOWNLOAD_FORMAT).toBe("mp3");
  expect(isDownloadFormat("flac")).toBe(true);
  expect(isDownloadFormat("ogg")).toBe(true);
  expect(isDownloadFormat("opus")).toBe(false);
  expect(isDownloadFormat(42)).toBe(false);
});

test("download formats: normalizeDownloadFormat falls back to mp3", () => {
  expect(normalizeDownloadFormat("flac")).toBe("flac");
  expect(normalizeDownloadFormat("ogg")).toBe("ogg");
  expect(normalizeDownloadFormat("m4a")).toBe("m4a");
  expect(normalizeDownloadFormat("wav")).toBe("mp3");
  expect(normalizeDownloadFormat(undefined)).toBe("mp3");
  expect(normalizeDownloadFormat(null)).toBe("mp3");
});

test("download formats: config service round-trips flac and ogg, default stays mp3", async () => {
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const config = getConfigService();
  const previous = config.get("downloadFormat");
  try {
    config.set("downloadFormat", "flac");
    expect(config.get("downloadFormat")).toBe("flac");
    config.set("downloadFormat", "ogg");
    expect(config.get("downloadFormat")).toBe("ogg");
  } finally {
    config.set("downloadFormat", previous ?? "mp3");
  }
});

test("download formats: flac conversion is lossless with attached-pic cover", () => {
  const args = convertArgs({
    format: "flac",
    destinationPath: "/tmp/out.flac",
    coverPath: "/tmp/cover.jpg",
  });
  expect(args).toContain("flac");
  expect(args).toContain("-codec:a");
  expect(args).not.toContain("libmp3lame");
  expect(args).not.toContain("aac");
  expect(args).not.toContain("-b:a");
  expect(args).toContain("-map");
  expect(args).toContain("1:v:0");
  expect(args).toContain("attached_pic");
  expect(args).toContain("title=Test Song");
  expect(args[args.length - 1]).toBe("/tmp/out.flac");
});

test("download formats: flac without cover drops the video stream", () => {
  const args = convertArgs({
    format: "flac",
    destinationPath: "/tmp/out.flac",
  });
  expect(args).toContain("-vn");
  expect(args).not.toContain("1:v:0");
  expect(args).not.toContain("attached_pic");
});

test("download formats: ogg conversion uses libvorbis and a picture comment, never a video stream", () => {
  const args = convertArgs({
    format: "ogg",
    destinationPath: "/tmp/out.ogg",
    coverPath: "/tmp/cover.jpg",
    oggCoverPictureBase64: "QUFBQQ==",
  });
  expect(args).toContain("libvorbis");
  expect(args).toContain("-q:a");
  expect(args).not.toContain("1:v:0");
  expect(args).not.toContain("attached_pic");
  expect(args).toContain("-vn");
  expect(
    args.some(arg => arg.startsWith("METADATA_BLOCK_PICTURE=QUFBQQ==")),
  ).toBe(true);
  expect(args).toContain("title=Test Song");
});

test("download formats: ogg without a usable picture block stays audio-only", () => {
  const args = convertArgs({
    format: "ogg",
    destinationPath: "/tmp/out.ogg",
    coverPath: "/tmp/cover.jpg",
  });
  expect(args).toContain("libvorbis");
  expect(args.some(arg => arg.startsWith("METADATA_BLOCK_PICTURE="))).toBe(
    false,
  );
});

test("download formats: mp3 and m4a args are unchanged regressions", () => {
  const mp3 = convertArgs({ coverPath: "/tmp/cover.jpg" });
  expect(mp3).toContain("libmp3lame");
  expect(mp3).toContain("attached_pic");
  expect(mp3).toContain("title=Album cover");

  const m4a = convertArgs({
    format: "m4a",
    destinationPath: "/tmp/out.m4a",
    coverPath: "/tmp/cover.jpg",
  });
  expect(m4a).toContain("aac");
  expect(m4a).toContain("192k");
  expect(m4a).toContain("attached_pic");
  expect(m4a).not.toContain("title=Album cover");
});

function syntheticJpeg(width, height) {
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const sofBody = Buffer.alloc(15);
  sofBody[0] = 8;
  sofBody.writeUInt16BE(height, 1);
  sofBody.writeUInt16BE(width, 3);
  sofBody[5] = 3;
  const sof = Buffer.concat([
    Buffer.from([0xff, 0xc0]),
    (() => {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(sofBody.length + 2, 0);
      return len;
    })(),
    sofBody,
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    sof,
    Buffer.from([0xff, 0xd9]),
  ]);
}

test("download formats: ogg picture block embeds jpeg cover metadata", () => {
  const jpeg = syntheticJpeg(640, 480);
  const base64 = buildOggCoverPictureBase64(jpeg);
  expect(base64).toBeTruthy();
  const block = Buffer.from(base64, "base64");
  expect(block.readUInt32BE(0)).toBe(3);
  const mimeLength = block.readUInt32BE(4);
  expect(block.subarray(8, 8 + mimeLength).toString("ascii")).toBe(
    "image/jpeg",
  );
  const offset = 8 + mimeLength;
  expect(block.readUInt32BE(offset)).toBe(0);
  expect(block.readUInt32BE(offset + 4)).toBe(640);
  expect(block.readUInt32BE(offset + 8)).toBe(480);
  const dataLength = block.readUInt32BE(offset + 20);
  expect(
    block.subarray(offset + 24, offset + 24 + dataLength).equals(jpeg),
  ).toBe(true);
});

test("download formats: ogg picture block supports png and rejects junk", () => {
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(320, 16);
  png.writeUInt32BE(200, 20);
  const base64 = buildOggCoverPictureBase64(png);
  expect(base64).toBeTruthy();
  const block = Buffer.from(base64, "base64");
  const mimeLength = block.readUInt32BE(4);
  expect(block.subarray(8, 8 + mimeLength).toString("ascii")).toBe("image/png");

  expect(buildOggCoverPictureBase64(Buffer.from("not an image"))).toBeNull();
  expect(
    buildOggCoverPictureBase64(Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
  ).toBeNull();
});

test("download formats: destination paths use .flac and .ogg extensions", () => {
  expect(getTrackDestinationPath(sampleTrack, "/dl", "flac")).toBe(
    path.join(
      "/dl",
      "Test Artist",
      "Test Album",
      "Test Song [abc123XYZ01].flac",
    ),
  );
  expect(getTrackDestinationPath(sampleTrack, "/dl", "ogg")).toBe(
    path.join(
      "/dl",
      "Test Artist",
      "Test Album",
      "Test Song [abc123XYZ01].ogg",
    ),
  );
  expect(getLegacyTrackDestinationPath(sampleTrack, "/dl", "flac")).toBe(
    path.join("/dl", "Test Artist", "Test Album", "Test Song.flac"),
  );
  expect(getDownloadFormatExtension("ogg")).toBe("ogg");
  expect(orderedDownloadFormats("flac")).toEqual(["flac", "mp3", "m4a", "ogg"]);
  expect(orderedDownloadFormats(undefined)).toEqual([
    "mp3",
    "m4a",
    "flac",
    "ogg",
  ]);
});

function writeFakeDownload(root, format) {
  const dest = getTrackDestinationPath(sampleTrack, root, format);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, "fake");
  return dest;
}

test("download formats: local lookup finds a flac file when mp3 is configured", () => {
  const root = makeTempDir("ymc-local-flac-fallback");
  const flacPath = writeFakeDownload(root, "flac");
  const resolved = resolveLocalTrackPath(sampleTrack, {
    downloadDirectory: root,
    downloadFormat: "mp3",
    indexPath: path.join(root, "missing-index.json"),
  });
  expect(resolved).toBe(flacPath);
});

test("download formats: local lookup prefers the configured format", () => {
  const root = makeTempDir("ymc-local-format-preference");
  const mp3Path = writeFakeDownload(root, "mp3");
  const flacPath = writeFakeDownload(root, "flac");
  const indexPath = path.join(root, "missing-index.json");

  expect(
    resolveLocalTrackPath(sampleTrack, {
      downloadDirectory: root,
      downloadFormat: "flac",
      indexPath,
    }),
  ).toBe(flacPath);
  expect(
    resolveLocalTrackPath(sampleTrack, {
      downloadDirectory: root,
      downloadFormat: "mp3",
      indexPath,
    }),
  ).toBe(mp3Path);
});

test("download formats: legacy ogg path and index entries round-trip", () => {
  const root = makeTempDir("ymc-local-ogg-legacy");
  const indexPath = path.join(root, "downloads-index.json");
  const legacy = getLegacyTrackDestinationPath(sampleTrack, root, "ogg");
  mkdirSync(path.dirname(legacy), { recursive: true });
  writeFileSync(legacy, "fake");

  expect(
    resolveLocalTrackPath(sampleTrack, {
      downloadDirectory: root,
      downloadFormat: "ogg",
      indexPath,
    }),
  ).toBe(legacy);

  upsertDownloadsIndexEntry(sampleTrack.videoId, legacy, "ogg", indexPath);
  const index = loadDownloadsIndex(indexPath);
  expect(index.tracks[sampleTrack.videoId]?.format).toBe("ogg");
  expect(resolveLocalTrackPath(sampleTrack, { indexPath })).toBe(
    path.resolve(legacy),
  );
});

test("download formats: web remote config accepts flac/ogg and drops unknown formats", () => {
  expect(filterWebRemoteConfig({ downloadFormat: "flac", volume: 42 })).toEqual(
    { downloadFormat: "flac", volume: 42 },
  );
  expect(filterWebRemoteConfig({ downloadFormat: "ogg" })).toEqual({
    downloadFormat: "ogg",
  });
  expect(filterWebRemoteConfig({ downloadFormat: "wav", volume: 10 })).toEqual({
    volume: 10,
  });
  expect(filterWebRemoteConfig({ downloadFormat: 42 })).toEqual({});
});

test("download formats: queue persists the format snapshot and passes it to the worker", async () => {
  const {
    getDownloadQueueService,
    parseDownloadQueueFileContent,
    resetDownloadQueueServiceForTests,
    setDownloadQueueFilePathForTests,
  } = await import("../source/services/download/download-queue.service.ts");
  const { getConfigService } =
    await import("../source/services/config/config.service.ts");
  const { getDownloadService } =
    await import("../source/services/download/download.service.ts");

  const baseJob = {
    id: "dl_fmt",
    name: "Mix",
    tracks: [sampleTrack],
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  expect(
    parseDownloadQueueFileContent({
      schemaVersion: 1,
      jobs: [{ ...baseJob, format: "flac" }],
    }).jobs[0].format,
  ).toBe("flac");
  expect(
    parseDownloadQueueFileContent({
      schemaVersion: 1,
      jobs: [{ ...baseJob, format: "bogus" }],
    }).jobs[0].format,
  ).toBe("mp3");
  expect(
    parseDownloadQueueFileContent({ schemaVersion: 1, jobs: [baseJob] }).jobs[0]
      .format,
  ).toBeUndefined();

  const root = mkdtempSync(path.join(os.tmpdir(), "ymc-dlq-format-"));
  __fileTeardowns.push(() => rmSync(root, { recursive: true, force: true }));
  setDownloadQueueFilePathForTests(path.join(root, "download-queue.json"));

  const config = getConfigService();
  const previousFormat = config.get("downloadFormat");
  const service = getDownloadService();
  const originalDownloadTracks = service.downloadTracks.bind(service);
  let seenOptions;
  service.downloadTracks = async (_tracks, options) => {
    seenOptions = options;
    return { downloaded: 1, skipped: 0, failed: 0, cancelled: 0, errors: [] };
  };

  try {
    config.set("downloadFormat", "ogg");
    const queue = getDownloadQueueService();
    await queue.hydrate();
    const { job } = await queue.enqueue("Format Mix", [sampleTrack]);
    expect(job.format).toBe("ogg");

    for (let attempt = 0; attempt < 200 && !seenOptions; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    expect(seenOptions?.format).toBe("ogg");
  } finally {
    service.downloadTracks = originalDownloadTracks;
    config.set("downloadFormat", previousFormat ?? "mp3");
    resetDownloadQueueServiceForTests();
    setDownloadQueueFilePathForTests(null);
  }
});

function hasBinary(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0;
}

test("download formats: real ffmpeg writes tagged flac and ogg with embedded cover", () => {
  if (
    !hasBinary("ffmpeg", ["-version"]) ||
    !hasBinary("ffprobe", ["-version"])
  ) {
    return;
  }
  const root = makeTempDir("ymc-ffmpeg-formats");
  const source = path.join(root, "in.wav");
  const cover = path.join(root, "cover.jpg");
  expect(
    spawnSync(
      "ffmpeg",
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        source,
      ],
      { encoding: "utf8" },
    ).status,
  ).toBe(0);
  expect(
    spawnSync(
      "ffmpeg",
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=64x64:d=0.1",
        "-frames:v",
        "1",
        cover,
      ],
      { encoding: "utf8" },
    ).status,
  ).toBe(0);

  const coverBytes = spawnSync("cat", [cover]).stdout;
  const probe = filePath => {
    const result = spawnSync(
      "ffprobe",
      [
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout);
  };
  const lowerTags = info => {
    const tags = {};
    // Vorbis comments surface on the audio stream; FLAC tags on the format.
    const sources = [
      info.format?.tags ?? {},
      ...(info.streams ?? []).map(stream => stream.tags ?? {}),
    ];
    for (const source of sources) {
      for (const [key, value] of Object.entries(source)) {
        const lowerKey = key.toLowerCase();
        // Format tags win over per-stream tags (cover stream has its own title).
        if (!(lowerKey in tags)) {
          tags[lowerKey] = value;
        }
      }
    }
    return tags;
  };

  const flacOut = path.join(root, "out.flac");
  const flacArgs = buildFfmpegConvertArgs({
    format: "flac",
    sourcePath: source,
    destinationPath: flacOut,
    metadataArgs,
    coverPath: cover,
  });
  expect(spawnSync("ffmpeg", flacArgs, { encoding: "utf8" }).status).toBe(0);
  const flacInfo = probe(flacOut);
  expect(flacInfo.streams.some(stream => stream.codec_name === "flac")).toBe(
    true,
  );
  expect(
    flacInfo.streams.some(
      stream =>
        stream.codec_type === "video" && stream.disposition?.attached_pic === 1,
    ),
  ).toBe(true);
  expect(lowerTags(flacInfo).title).toBe("Test Song");

  const oggOut = path.join(root, "out.ogg");
  const oggArgs = buildFfmpegConvertArgs({
    format: "ogg",
    sourcePath: source,
    destinationPath: oggOut,
    metadataArgs,
    coverPath: cover,
    oggCoverPictureBase64: buildOggCoverPictureBase64(coverBytes) ?? undefined,
  });
  expect(spawnSync("ffmpeg", oggArgs, { encoding: "utf8" }).status).toBe(0);
  const oggInfo = probe(oggOut);
  expect(oggInfo.streams.some(stream => stream.codec_name === "vorbis")).toBe(
    true,
  );
  expect(
    oggInfo.streams.some(
      stream =>
        stream.codec_type === "video" && stream.disposition?.attached_pic === 1,
    ),
  ).toBe(true);
  expect(lowerTags(oggInfo).title).toBe("Test Song");
  expect(lowerTags(oggInfo).artist).toBe("Test Artist");
});
