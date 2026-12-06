/**
 * User-facing status line after enqueueing a download job.
 */
export function formatDownloadQueuedMessage(options: {
  name: string;
  trackCount: number;
  queuePosition: number;
}): string {
  const { name, trackCount, queuePosition } = options;
  if (queuePosition <= 0) {
    return `Queued "${name}" (${trackCount} track(s)). Starting… Ctrl+Shift+D manage.`;
  }
  return `Queued "${name}" (${trackCount} track(s)) behind ${queuePosition} job(s). Ctrl+Shift+D manage.`;
}
