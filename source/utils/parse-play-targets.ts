const YOUTUBE_VIDEO_ID = /^[\w-]{11}$/;

export function parsePlayTargetLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  if (YOUTUBE_VIDEO_ID.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.replace(/^\//, "").split("/")[0];
      return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "music.youtube.com") {
      const videoId = url.searchParams.get("v");
      if (videoId && YOUTUBE_VIDEO_ID.test(videoId)) {
        return videoId;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function parsePlayTargetsFromText(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const id = parsePlayTargetLine(line);
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    ids.push(id);
  }

  return ids;
}
