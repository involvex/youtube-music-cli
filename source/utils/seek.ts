export const SEEK_STEP_SECONDS = 10;

export function nextSeekPosition(
  progress: number,
  deltaSeconds: number,
  duration: number,
): number {
  const current = Number.isFinite(progress) ? progress : 0;
  const delta = Number.isFinite(deltaSeconds) ? deltaSeconds : 0;
  const next = current + delta;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.max(0, Math.min(next, duration));
  }
  return Math.max(0, next);
}
