const MIN_RESUME_SECONDS = 3;
const END_MARGIN_SECONDS = 10;

/**
 * Offset passed to mpv `loadfile` when restoring a YouTube track.
 * Returns 0 when the saved position is at or below the previous-track
 * restart bar (3s) or when fewer than 10s remain and duration is known.
 */
export function getResumeOffsetSeconds(
  progressSeconds: number,
  durationSeconds?: number | null,
): number {
  if (
    !Number.isFinite(progressSeconds) ||
    progressSeconds <= MIN_RESUME_SECONDS
  ) {
    return 0;
  }

  if (
    durationSeconds !== undefined &&
    durationSeconds !== null &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0 &&
    durationSeconds - progressSeconds < END_MARGIN_SECONDS
  ) {
    return 0;
  }

  return progressSeconds;
}

export function buildLoadfileCommand(
  url: string,
  startSeconds?: number,
): string[] {
  if (
    startSeconds === undefined ||
    !Number.isFinite(startSeconds) ||
    startSeconds <= 0
  ) {
    return ["loadfile", url];
  }

  const rounded = Math.round(startSeconds * 1000) / 1000;
  if (rounded <= 0) {
    return ["loadfile", url];
  }

  return ["loadfile", url, "replace", `start=${rounded}`];
}
