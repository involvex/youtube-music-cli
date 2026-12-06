# Download Manager UI

> Created 2026-12-06. Roadmap item after two-way playlist sync. No release cut in this batch.

**Goal:** Persisted multi-job download queue with Ink manager (reorder / cancel), wrapping the existing single-batch `DownloadService`.

## Scope

1. `download-queue.service.ts` — jobs file `~/.youtube-music-cli/download-queue.json`; enqueue; sequential worker via `downloadTracks`; cancel active; remove/reorder pending; clear finished; listeners for UI.
2. Ink `VIEW.DOWNLOADS` + `Ctrl+Shift+D` — list jobs, reorder pending (`[` / `]`), cancel/remove (`x`), clear finished (`c`).
3. Shift+D call sites enqueue instead of exclusive `downloadTracks` (Search / Playlists / Favorites / immersive).
4. Tests for queue persist + reorder + cancel handoff; update SUGGESTIONS / roadmap / README. Skip version bump / release.

## Out of scope

- Web companion download UI
- Parallel multi-worker downloads
- Immersive full-screen downloads overlay (enqueue + cancel-active only)
