import process from "node:process";

import { getAuthService } from "../services/auth/auth.service.ts";
import { getConfigService } from "../services/config/config.service.ts";
import { setCurrentStreamStation } from "../services/download/current-stream.ts";
import { getDownloadQueueService } from "../services/download/download-queue.service.ts";
import { getDownloadService } from "../services/download/download.service.ts";
import { toggleCurrentStreamRecording } from "../services/download/recording-toggle.ts";
import { getFavoritesManager } from "../services/favorites/favorites.service.ts";
import { recordListeningHistoryPlay } from "../services/history/history.service.ts";
import { logger } from "../services/logger/logger.service.ts";
import {
  loadPlayerState,
  savePlayerState,
} from "../services/player-state/player-state.service.ts";
import {
  AUTOPLAY_MAX_FAILED_CYCLES,
  AUTOPLAY_RETRY_DELAY_MS,
  AUTOPLAY_TICK_MS,
  buildAutoplaySeedPlan,
  getTracksAhead,
  isAtExplicitQueueEnd,
  mergeSuggestionTracksForAutoplay,
  recordSessionTrack,
  shouldDeferPauseAtQueueEnd,
  shouldPrefetchAutoplay,
  shouldResumeAfterPrefetch,
} from "../services/player/autoplay-coordinator.ts";
import { ensurePlaybackDependencies } from "../services/player/dependency-check.service.ts";
import {
  ADVANCE_DEBOUNCE_MS,
  ADVANCE_GRACE_MS,
  BACKGROUND_PLAYBACK_TTL_MS,
  PLAYBACK_STALL_MS,
  shouldApplyMpvPauseSync,
  shouldDebounceAdvance,
  shouldIgnoreEofWhileAdvancing,
} from "../services/player/mpv-event-policy.ts";
import { getPlayerService } from "../services/player/player.service.ts";
import { getResumeOffsetSeconds } from "../services/player/resume-offset.ts";
import { formatPlaybackErrorMessage } from "../services/player/ytdl-cookies.ts";
import { recordRadioStationPlay } from "../services/radio-stations/radio-station-history.service.ts";
import { DISCOVERY_RADIO_SEED } from "../services/radio/discovery-queue.service.ts";
import { getRadioService } from "../services/radio/radio.service.ts";
import { getWebServerManager } from "../services/web/web-server-manager.ts";
import { getMusicService } from "../services/youtube-music/api.ts";
import { getYtDlpStreamUrl } from "../services/youtube-music/ytdlp-stream-url.ts";
import type { Flags } from "../types/cli.types.ts";
import type { RadioStation } from "../types/radio-station.types.ts";
import type { RadioSeed } from "../types/radio.types.ts";
import type {
  Playlist,
  SearchResult,
  Track,
} from "../types/youtube-music.types.ts";
import { formatDownloadQueuedMessage } from "../utils/download-queue-message.ts";
import { nextSeekPosition } from "../utils/seek.ts";
import {
  addTrackToSavedPlaylist,
  createMixFromResult,
  loadPlaylists,
  playSearchResult,
  radioSeedFromSearchResult,
  removeTrackFromSavedPlaylist,
} from "./actions/playback-actions.ts";
import { showImmersiveBootScreen } from "./boot-screen.ts";
import { ImmersiveEngine } from "./immersive-engine.ts";
import {
  registerGlobalHotkeys,
  unregisterGlobalHotkeys,
} from "./native/hotkeys.ts";
import { showTrackChangeToast } from "./native/notifications.ts";
import { updateTrayIcon } from "./native/tray.ts";
import {
  buildImmersiveSettingsRows,
  createSleepTimerState,
  cycleImmersiveSetting,
  getSettingsTextDraft,
  saveSettingsTextField,
  type SettingsTextField,
} from "./settings/settings-items.ts";
import {
  advanceQueue,
  appendTracksForAutoplay,
  createInitialImmersiveState,
  cycleRepeat,
  formatRepeatLabel,
  type ImmersivePlayerState,
  previousQueue,
  resolveImmersiveTrackPlayUrl,
  resolveRandomFavoriteStartIndex,
  setQueue,
  toggleAutoplay,
  toggleShuffle,
  trackArtists,
} from "./state/queue-state.ts";

export interface ImmersiveAppOptions {
  flags?: Flags;
  discoMode?: boolean;
}

const sleepTimerState = createSleepTimerState();

function getPlaybackOptions(volume: number) {
  const config = getConfigService();
  return {
    volume,
    speed: 1,
    audioNormalization: config.get("audioNormalization"),
    volumeFadeDuration: config.get("volumeFadeDuration"),
    gaplessPlayback: config.get("gaplessPlayback"),
    crossfadeDuration: config.get("crossfadeDuration"),
    equalizerPreset: config.get("equalizerPreset"),
    proxy: config.get("proxy"),
    cookiesFile: config.get("cookiesFile"),
    cookiesFromBrowser: config.get("cookiesFromBrowser"),
    mpvExtraArgs: config.get("mpvExtraArgs"),
  };
}

export async function resolveInitialTrack(flags?: Flags): Promise<{
  tracks: Track[];
  queueIndex: number;
  startPlaying: boolean;
  savedProgress: number;
  savedVolume?: number;
  radioSeed?: RadioSeed | null;
}> {
  const musicService = getMusicService();

  if (flags?.radioSeed) {
    const tracks = await getRadioService().fetchTracksForSeed(flags.radioSeed);
    if (tracks.length === 0) {
      throw new Error(`No tracks found for ${flags.radioSeed.name}`);
    }
    return {
      tracks,
      queueIndex: 0,
      startPlaying: true,
      savedProgress: 0,
      radioSeed: flags.radioSeed,
    };
  }

  if (flags?.playTrack) {
    const track = await musicService.getTrack(flags.playTrack);
    if (!track) {
      throw new Error(`Track not found: ${flags.playTrack}`);
    }
    return {
      tracks: [track],
      queueIndex: 0,
      startPlaying: true,
      savedProgress: 0,
    };
  }

  if (flags?.searchQuery) {
    const response = await musicService.search(flags.searchQuery, {
      type: "songs",
      limit: 10,
    });
    const tracks = response.results
      .filter(result => result.type === "song")
      .map(result => result.data as Track);
    if (tracks.length === 0) {
      throw new Error(`No playable tracks found for: "${flags.searchQuery}"`);
    }
    return { tracks, queueIndex: 0, startPlaying: true, savedProgress: 0 };
  }

  if (flags?.playPlaylist) {
    const playlist = await musicService.getPlaylist(flags.playPlaylist);
    if (playlist.tracks.length === 0) {
      throw new Error(
        `No playable tracks found in playlist: ${flags.playPlaylist}`,
      );
    }
    return {
      tracks: playlist.tracks,
      queueIndex: 0,
      startPlaying: true,
      savedProgress: 0,
    };
  }

  const persisted = await loadPlayerState();
  if (persisted?.currentTrack) {
    const tracks =
      persisted.queue.length > 0 ? persisted.queue : [persisted.currentTrack];
    return {
      tracks,
      queueIndex: Math.min(
        persisted.queuePosition,
        Math.max(0, tracks.length - 1),
      ),
      startPlaying: true,
      savedProgress: persisted.progress,
      savedVolume: persisted.volume,
    };
  }

  return { tracks: [], queueIndex: 0, startPlaying: false, savedProgress: 0 };
}

async function tryReattachBackgroundPlayback(
  state: ImmersivePlayerState,
  playerService: ReturnType<typeof getPlayerService>,
  config: ReturnType<typeof getConfigService>,
  waitForTimePos: (timeoutMs: number) => Promise<boolean>,
): Promise<boolean> {
  const bgState = config.getBackgroundPlaybackState();
  if (!bgState.enabled || !bgState.ipcPath) {
    return false;
  }

  const ageMs = Date.now() - Date.parse(bgState.timestamp);
  if (Number.isNaN(ageMs) || ageMs > BACKGROUND_PLAYBACK_TTL_MS) {
    config.clearBackgroundPlaybackState();
    return false;
  }

  const videoId = bgState.currentUrl.match(/[?&]v=([^&]+)/)?.[1];

  try {
    await playerService.reattach(bgState.ipcPath, {
      trackId: videoId,
      currentUrl: bgState.currentUrl,
    });
    const healthy = await waitForTimePos(2000);
    if (!healthy) {
      playerService.stop();
      config.clearBackgroundPlaybackState();
      return false;
    }

    config.clearBackgroundPlaybackState();
    state.isPlaying = true;
    playerService.resume();
    return true;
  } catch {
    config.clearBackgroundPlaybackState();
    return false;
  }
}

export async function startImmersiveApp(
  options: ImmersiveAppOptions = {},
): Promise<void> {
  if (process.platform !== "win32") {
    console.error("Immersive mode is only supported on Windows.");
    process.exit(1);
  }

  const dependencyCheck = await ensurePlaybackDependencies({
    interactive: true,
  });
  if (!dependencyCheck.ready) {
    process.exit(1);
  }

  const config = getConfigService();
  const { maybeRefreshSmartPlaylistsOnLaunch } =
    await import("../services/smart-playlist/smart-playlist-boot.ts");
  maybeRefreshSmartPlaylistsOnLaunch();
  getAuthService().ensureBackgroundTokenRefresh();
  const playerService = getPlayerService();
  const musicService = getMusicService();
  const favoritesManager = getFavoritesManager();
  await favoritesManager.ensureLoaded();
  const discoMode = options.discoMode ?? process.env.DISCO_MODE === "true";

  const initialVolume = options.flags?.volume ?? config.get("volume");
  const state = createInitialImmersiveState({
    volume: initialVolume,
    isDiscoMode: discoMode,
  });

  playerService.setVolume(initialVolume);

  const {
    tracks,
    queueIndex,
    startPlaying,
    savedProgress,
    savedVolume,
    radioSeed: launchRadioSeed,
  } = await resolveInitialTrack(options.flags);
  const persisted = await loadPlayerState();
  if (persisted && !options.flags?.radioSeed) {
    state.shuffle = persisted.shuffle;
    state.repeat = persisted.repeat;
    state.autoplay = persisted.autoplay ?? true;
  }
  if (launchRadioSeed) {
    state.radioIsActive = true;
    state.radioSeed = launchRadioSeed;
    state.autoplay = true;
  }
  if (tracks.length > 0) {
    setQueue(state, tracks, queueIndex);
    if (persisted?.explicitQueueLength !== undefined && !launchRadioSeed) {
      state.explicitQueueLength = persisted.explicitQueueLength;
    }
    state.currentTime = savedProgress;
    if (state.currentTrack?.duration) {
      state.duration = state.currentTrack.duration;
    }
    if (savedVolume !== undefined) {
      state.volume = savedVolume;
      playerService.setVolume(savedVolume);
    }
  }

  let engine: ImmersiveEngine | null = null;
  let eofTimestamp = 0;
  let isAdvancing = false;
  let lastAdvanceAt = -ADVANCE_DEBOUNCE_MS;
  let advanceGraceUntil = 0;
  let lastTimePosChangeAt = Date.now();
  let lastObservedTimePos = state.currentTime;
  let stallNotified = false;
  let reattachTimePosWaiter: (() => void) | null = null;
  let fetchedForVideoId: string | null = null;
  let isFetchingAutoplay = false;
  let sessionHistory: string[] = persisted?.sessionHistory ?? [];
  let historySeedCursor = 0;
  let waitingForAutoplayAtQueueEnd = false;
  let autoplayFailedCycles = 0;
  let autoplayRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let radioPhaseNotified = false;

  const getAutoplayQueueState = () => ({
    autoplay: state.autoplay,
    isPlaying: state.isPlaying,
    repeat: state.repeat,
    shuffle: state.shuffle,
    queueLength: state.queue.length,
    queuePosition: state.queueIndex,
    currentTrackVideoId: state.currentTrack?.videoId ?? null,
    radioIsActive: state.radioIsActive,
    explicitQueueLength: state.explicitQueueLength,
  });

  const beginAdvanceGrace = (): void => {
    advanceGraceUntil = Date.now() + ADVANCE_GRACE_MS;
  };

  const clearAdvanceGrace = (): void => {
    advanceGraceUntil = 0;
  };

  const persistImmersivePlayerState = (): void => {
    const payload = {
      currentTrack: state.currentTrack,
      queue: state.queue,
      queuePosition: state.queueIndex,
      progress: state.currentTime,
      volume: state.volume,
      shuffle: state.shuffle,
      repeat: state.repeat,
      autoplay: state.autoplay,
      sessionHistory,
      explicitQueueLength: state.explicitQueueLength,
    };
    void savePlayerState(payload);
  };

  const scheduleAutoplayRetry = (waitingAtQueueEnd: boolean): void => {
    if (autoplayRetryTimer) {
      return;
    }
    autoplayRetryTimer = setTimeout(() => {
      autoplayRetryTimer = null;
      void runAutoplayTick({ waitingAtQueueEnd });
    }, AUTOPLAY_RETRY_DELAY_MS);
  };

  const waitForTimePos = (timeoutMs: number): Promise<boolean> =>
    new Promise(resolve => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        reattachTimePosWaiter = null;
        clearTimeout(timer);
        resolve(ok);
      };
      reattachTimePosWaiter = () => finish(true);
      const timer = setTimeout(() => finish(false), timeoutMs);
    });

  const playTrackAtIndex = async (
    index: number,
    startSeconds = 0,
  ): Promise<void> => {
    const track = state.queue[index];
    if (!track) {
      return;
    }

    state.queueIndex = index;
    state.currentTrack = track;
    state.playbackMode = "youtube";
    state.currentStation = null;
    state.streamNowPlaying = null;
    fetchedForVideoId = null;
    sessionHistory = recordSessionTrack(sessionHistory, track.videoId);

    const resolved = resolveImmersiveTrackPlayUrl(track);
    let trackUrl = resolved.url;
    const notificationsEnabled = config.get("notifications") ?? false;
    const resumeAt =
      Number.isFinite(startSeconds) && startSeconds > 0 ? startSeconds : 0;

    isAdvancing = true;
    beginAdvanceGrace();
    state.currentTime = resumeAt;

    try {
      if (resolved.source === "youtube") {
        try {
          trackUrl = await getYtDlpStreamUrl(track.videoId);
        } catch {
          // Fall back to the watch URL; mpv/ytdl may still succeed.
        }
      }
      const playbackOptions = {
        ...getPlaybackOptions(state.volume),
        ...(resumeAt > 0 ? { startSeconds: resumeAt } : {}),
      };
      const bgState = config.getBackgroundPlaybackState();
      if (
        bgState.enabled &&
        bgState.ipcPath &&
        bgState.currentUrl === trackUrl
      ) {
        try {
          await playerService.reattach(bgState.ipcPath, {
            trackId: track.videoId,
            currentUrl: trackUrl,
          });
          config.clearBackgroundPlaybackState();
        } catch {
          config.clearBackgroundPlaybackState();
          await playerService.play(trackUrl, playbackOptions);
        }
      } else {
        await playerService.play(trackUrl, playbackOptions);
      }

      playerService.resume();
      state.isPlaying = true;
      void recordListeningHistoryPlay(track);

      if (track.duration) {
        state.duration = track.duration;
      }

      const title = track.title;
      const artist = trackArtists(track);
      updateTrayIcon(`${title} - ${artist}`);
      if (notificationsEnabled) {
        showTrackChangeToast(
          title,
          resolved.source === "local" ? `${artist} · Local` : artist,
        );
      }
    } catch (error) {
      state.isPlaying = false;
      clearAdvanceGrace();
      playerService.stop();
      const message = formatPlaybackErrorMessage(error, {
        knownYouTubeSource: resolved.source === "youtube",
      });
      showTrackChangeToast("Playback error", message);
    } finally {
      isAdvancing = false;
      persistImmersivePlayerState();
    }
  };

  const queueAndPlay = async (
    nextTracks: Track[],
    startIndex = 0,
  ): Promise<void> => {
    if (nextTracks.length === 0) {
      return;
    }
    await getDownloadService().stopRecordingIfSourceChanged(null);
    setCurrentStreamStation(null);
    setQueue(state, nextTracks, startIndex);
    radioPhaseNotified = false;
    state.isPlaying = true;
    beginAdvanceGrace();
    await playTrackAtIndex(state.queueIndex);
    persistImmersivePlayerState();
    if (state.autoplay) {
      void runAutoplayTick();
    }
  };

  const playRadioStream = async (station: RadioStation): Promise<void> => {
    await getDownloadService().stopRecordingIfSourceChanged(station.id);
    setCurrentStreamStation(station);
    recordRadioStationPlay(station);
    getWebServerManager().refreshRadioHistory();
    state.playbackMode = "stream";
    state.currentStation = station;
    state.streamNowPlaying = null;
    state.currentTrack = null;
    state.queue = [];
    state.queueIndex = 0;
    state.explicitQueueLength = 0;
    state.radioIsActive = false;
    state.radioSeed = null;
    state.autoplay = false;
    state.currentTime = 0;
    state.duration = 0;
    fetchedForVideoId = null;
    waitingForAutoplayAtQueueEnd = false;
    radioPhaseNotified = false;

    const notificationsEnabled = config.get("notifications") ?? false;
    isAdvancing = true;
    beginAdvanceGrace();

    try {
      const { notifyStationClick } =
        await import("../services/radio-stations/radio-browser.service.ts");
      if (station.stationuuid) {
        notifyStationClick(station.stationuuid);
      }

      await playerService.play(station.streamUrl, {
        ...getPlaybackOptions(state.volume),
        trackId: station.id,
      });
      playerService.resume();
      state.isPlaying = true;
      updateTrayIcon(`${station.name} - LIVE`);
      if (notificationsEnabled) {
        showTrackChangeToast(station.name, "LIVE");
      }
    } catch (error) {
      state.isPlaying = false;
      clearAdvanceGrace();
      playerService.stop();
      const message =
        error instanceof Error ? error.message : "Stream playback failed";
      showTrackChangeToast("Playback error", message);
    } finally {
      isAdvancing = false;
      persistImmersivePlayerState();
    }
  };

  const playCurrent = async (): Promise<void> => {
    if (!state.currentTrack) {
      return;
    }
    await playTrackAtIndex(state.queueIndex);
  };

  const togglePlayback = async (): Promise<void> => {
    const hasSession = playerService.hasActivePlaybackSession();
    const hasMpv = playerService.hasMpvProcess();
    const loadedTrackId = playerService.getCurrentTrackId();
    const currentVideoId = state.currentTrack?.videoId ?? null;
    const canControl = hasSession || hasMpv;

    if (state.playbackMode === "stream" && state.currentStation) {
      if (canControl && state.isPlaying) {
        await playerService.pause();
        state.isPlaying = false;
        return;
      }

      if (
        canControl &&
        !state.isPlaying &&
        loadedTrackId === state.currentStation.id
      ) {
        await playerService.resume();
        state.isPlaying = true;
        return;
      }

      await playRadioStream(state.currentStation);
      return;
    }

    if (canControl && state.isPlaying) {
      await playerService.pause();
      state.isPlaying = false;
      return;
    }

    if (
      canControl &&
      !state.isPlaying &&
      loadedTrackId &&
      currentVideoId &&
      loadedTrackId === currentVideoId
    ) {
      await playerService.resume();
      state.isPlaying = true;
      return;
    }

    if (state.currentTrack) {
      await playCurrent();
    }
  };

  const handleNext = async (): Promise<void> => {
    const track = advanceQueue(state);
    if (track) {
      waitingForAutoplayAtQueueEnd = false;
      state.isPlaying = true;
      beginAdvanceGrace();
      await playTrackAtIndex(state.queueIndex);
      persistImmersivePlayerState();
      return;
    }

    if (shouldDeferPauseAtQueueEnd(state.autoplay, isFetchingAutoplay)) {
      waitingForAutoplayAtQueueEnd = true;
      fetchedForVideoId = null;
      state.isPlaying = true;
      beginAdvanceGrace();
      void runAutoplayTick({ waitingAtQueueEnd: true });
      return;
    }

    waitingForAutoplayAtQueueEnd = false;
    clearAdvanceGrace();
    void playerService.pause();
    state.isPlaying = false;
  };

  const runAutoplayTick = async (options?: {
    waitingAtQueueEnd?: boolean;
  }): Promise<void> => {
    const waitingAtQueueEnd =
      options?.waitingAtQueueEnd === true || waitingForAutoplayAtQueueEnd;
    const autoplayState = getAutoplayQueueState();
    if (
      !shouldPrefetchAutoplay(autoplayState, {
        fetchedForVideoId,
        isFetching: isFetchingAutoplay,
        waitingAtQueueEnd,
      })
    ) {
      return;
    }

    const seedVideoId = state.currentTrack?.videoId;
    if (!seedVideoId) {
      return;
    }

    const queueLengthBefore = state.queue.length;
    const wasAtEndOfQueue = state.queueIndex >= queueLengthBefore - 1;
    const progressBefore = state.currentTime;
    const durationBefore = state.duration;
    const trackTitle = state.currentTrack?.title ?? seedVideoId;

    isFetchingAutoplay = true;

    try {
      const { seeds, nextCursor } = buildAutoplaySeedPlan(
        seedVideoId,
        sessionHistory,
        historySeedCursor,
      );
      historySeedCursor = nextCursor;

      const queueIds = new Set(
        state.queue.map(queueTrack => queueTrack.videoId).filter(Boolean),
      );
      const recentPlayedIds = new Set(sessionHistory);

      let tracks: Track[] = [];
      for (const seed of seeds) {
        const rawTracks =
          state.radioIsActive && state.radioSeed
            ? await getRadioService().fetchMoreTracks(state.radioSeed)
            : await musicService.getSuggestions(seed);
        const merged = mergeSuggestionTracksForAutoplay(
          recentPlayedIds,
          queueIds,
          rawTracks,
        );
        if (merged.length > 0) {
          tracks = merged;
          fetchedForVideoId = seed;
          break;
        }
      }

      const added = appendTracksForAutoplay(state, tracks);
      if (added === 0) {
        fetchedForVideoId = null;
        autoplayFailedCycles++;
        if (
          waitingAtQueueEnd &&
          autoplayFailedCycles >= AUTOPLAY_MAX_FAILED_CYCLES
        ) {
          waitingForAutoplayAtQueueEnd = false;
          clearAdvanceGrace();
          void playerService.pause();
          state.isPlaying = false;
          showTrackChangeToast("Autoplay", "Could not find new tracks to play");
        } else if (waitingAtQueueEnd || wasAtEndOfQueue) {
          waitingForAutoplayAtQueueEnd = true;
          state.isPlaying = true;
          showTrackChangeToast("Autoplay", "No new tracks found, retrying…");
          scheduleAutoplayRetry(true);
        }
        return;
      }

      autoplayFailedCycles = 0;
      waitingForAutoplayAtQueueEnd = false;

      if (
        !radioPhaseNotified &&
        state.explicitQueueLength > 0 &&
        wasAtEndOfQueue &&
        state.queueIndex >= state.explicitQueueLength - 1
      ) {
        radioPhaseNotified = true;
        showTrackChangeToast("Autoplay", "Playing similar tracks");
      }

      logger.info(
        state.radioIsActive ? "Radio" : "Autoplay",
        state.radioIsActive
          ? "Immersive radio: added tracks"
          : "Immersive autoplay: added suggestions",
        {
          count: added,
          basedOn: trackTitle,
        },
      );

      persistImmersivePlayerState();

      if (
        shouldResumeAfterPrefetch(
          wasAtEndOfQueue,
          progressBefore,
          durationBefore,
        ) ||
        (waitingAtQueueEnd && wasAtEndOfQueue)
      ) {
        logger.info(
          "ImmersiveApp",
          "Autoplay: resuming playback via freshly added suggestions",
          {
            progress: progressBefore,
            duration: durationBefore,
          },
        );
        await handleNextFromEof(true);
      }
    } catch (error) {
      fetchedForVideoId = null;
      autoplayFailedCycles++;
      if (
        waitingAtQueueEnd &&
        autoplayFailedCycles >= AUTOPLAY_MAX_FAILED_CYCLES
      ) {
        waitingForAutoplayAtQueueEnd = false;
        clearAdvanceGrace();
        void playerService.pause();
        state.isPlaying = false;
        showTrackChangeToast("Autoplay", "Failed to fetch suggestions");
      } else if (waitingAtQueueEnd) {
        waitingForAutoplayAtQueueEnd = true;
        state.isPlaying = true;
        scheduleAutoplayRetry(true);
      }
      logger.warn("ImmersiveApp", "Autoplay: failed to fetch suggestions", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      isFetchingAutoplay = false;
    }
  };

  const handleNextFromEof = async (force = false): Promise<void> => {
    const now = Date.now();
    if (!force && shouldDebounceAdvance(lastAdvanceAt, now)) {
      return;
    }
    lastAdvanceAt = now;
    await handleNext();
  };

  const handlePrevious = async (): Promise<void> => {
    const track = previousQueue(state);
    if (track) {
      await playTrackAtIndex(state.queueIndex);
    }
  };

  playerService.onEvent(event => {
    if (event.ipcDisconnected) {
      void playerService.tryReconnectIpc().then(async ok => {
        if (!ok) {
          showTrackChangeToast("Lost mpv connection", "Press Space to resume");
          return;
        }
        lastTimePosChangeAt = Date.now();
        stallNotified = false;
        if (state.isPlaying) {
          await playerService.resume();
        }
      });
      return;
    }

    if (event.duration !== undefined) {
      state.duration = event.duration;
    }

    if (event.timePos !== undefined) {
      state.currentTime = event.timePos;
      if (event.timePos !== lastObservedTimePos) {
        lastObservedTimePos = event.timePos;
        lastTimePosChangeAt = Date.now();
        stallNotified = false;
        if (advanceGraceUntil > 0 && event.timePos > 0) {
          clearAdvanceGrace();
        }
      }
      if (reattachTimePosWaiter) {
        reattachTimePosWaiter();
      }
    }

    if (event.eof) {
      if (state.playbackMode === "stream") {
        return;
      }

      if (shouldIgnoreEofWhileAdvancing(isAdvancing)) {
        eofTimestamp = Date.now();
        return;
      }

      eofTimestamp = Date.now();
      if (state.repeat === "one" && state.currentTrack) {
        state.currentTime = 0;
        state.isPlaying = true;
        beginAdvanceGrace();
        void playTrackAtIndex(state.queueIndex);
        return;
      }
      void handleNextFromEof();
    }

    if (event.paused !== undefined) {
      if (waitingForAutoplayAtQueueEnd && event.paused) {
        return;
      }
      if (
        !shouldApplyMpvPauseSync({
          paused: event.paused,
          isAdvancing,
          eofTimestamp,
          advanceGraceUntil,
          isFetchingAutoplay,
          waitingForAutoplayAtQueueEnd,
        })
      ) {
        return;
      }
      state.isPlaying = !event.paused;
      if (event.paused) {
        stallNotified = false;
      }
    }

    if (event.streamMetadata !== undefined && state.playbackMode === "stream") {
      state.streamNowPlaying = event.streamMetadata;
      if (state.currentStation && event.streamMetadata) {
        const song =
          event.streamMetadata.artist && event.streamMetadata.title
            ? `${event.streamMetadata.artist} — ${event.streamMetadata.title}`
            : (event.streamMetadata.title ?? event.streamMetadata.raw);
        if (song) {
          updateTrayIcon(`${state.currentStation.name} - ${song}`);
        }
      }
    }
  });

  registerGlobalHotkeys({
    onTogglePlay: () => {
      void togglePlayback();
    },
    onNext: () => {
      void handleNext();
    },
    onPrevious: () => {
      void handlePrevious();
    },
  });

  const stallWatchdog = setInterval(() => {
    const now = Date.now();
    const inAdvanceGrace = advanceGraceUntil > 0 && now < advanceGraceUntil;

    if (
      !state.isPlaying ||
      isAdvancing ||
      inAdvanceGrace ||
      waitingForAutoplayAtQueueEnd
    ) {
      lastTimePosChangeAt = now;
      return;
    }

    const hasSession = playerService.hasActivePlaybackSession();
    if (!hasSession) {
      if (playerService.hasMpvProcess()) {
        if (now - lastTimePosChangeAt < PLAYBACK_STALL_MS || stallNotified) {
          return;
        }
        stallNotified = true;
        void playerService.tryReconnectIpc().then(async ok => {
          if (!state.isPlaying) {
            return;
          }
          if (ok) {
            lastTimePosChangeAt = Date.now();
            stallNotified = false;
            await playerService.resume();
            return;
          }
          state.isPlaying = false;
          showTrackChangeToast("Lost mpv connection", "Press Space to resume");
        });
        return;
      }

      lastTimePosChangeAt = now;
      return;
    }

    if (now - lastTimePosChangeAt >= PLAYBACK_STALL_MS && !stallNotified) {
      stallNotified = true;
      if (state.autoplay) {
        showTrackChangeToast("Playback slow", "Buffering…");
        const tracksAhead = getTracksAhead({
          queueLength: state.queue.length,
          queuePosition: state.queueIndex,
        });
        if (
          tracksAhead === 0 ||
          isAtExplicitQueueEnd({
            queuePosition: state.queueIndex,
            explicitQueueLength: state.explicitQueueLength,
          })
        ) {
          void runAutoplayTick({ waitingAtQueueEnd: true });
        }
      } else {
        state.isPlaying = false;
        showTrackChangeToast("Playback stalled", "Press Space to resume");
      }
    }
  }, 1000);

  const progressAdvanceCheck = setInterval(() => {
    if (
      !state.isPlaying ||
      isAdvancing ||
      state.duration <= 0 ||
      state.repeat === "one"
    ) {
      return;
    }

    if (state.currentTime < state.duration - 2) {
      return;
    }

    const hasNextTrack =
      state.queue.length > 0 &&
      (state.queueIndex < state.queue.length - 1 || state.autoplay);

    if (!hasNextTrack) {
      return;
    }

    void handleNextFromEof();
  }, 500);

  const autoplayTick = setInterval(() => {
    void runAutoplayTick();
  }, AUTOPLAY_TICK_MS);

  process.on("exit", () => {
    unregisterGlobalHotkeys();
    clearInterval(stallWatchdog);
    clearInterval(progressAdvanceCheck);
    clearInterval(autoplayTick);
    if (autoplayRetryTimer) {
      clearTimeout(autoplayRetryTimer);
    }
    getDownloadService().stopRecordingSync("exit");
    playerService.stop();
  });

  engine = new ImmersiveEngine({
    bootScreen: () => showImmersiveBootScreen(),
    discoMode: state.isDiscoMode,
    enableTray: true,
    enableNotifications: config.get("notifications") ?? false,
    getState: () => state,
    isFavorite: videoId => favoritesManager.isFavorite(videoId),
    onTogglePlay: () => {
      void togglePlayback();
    },
    onToggleDisco: () => {
      state.isDiscoMode = !state.isDiscoMode;
      engine?.setDiscoMode(state.isDiscoMode);
    },
    onVolumeUp: () => {
      state.volume = Math.min(100, state.volume + 5);
      playerService.setVolume(state.volume);
    },
    onVolumeDown: () => {
      state.volume = Math.max(0, state.volume - 5);
      playerService.setVolume(state.volume);
    },
    onNext: () => {
      void handleNext();
    },
    onPrevious: () => {
      void handlePrevious();
    },
    onSeek: (deltaSeconds: number) => {
      if (state.playbackMode === "stream") {
        return;
      }
      const nextTime = nextSeekPosition(
        state.currentTime,
        deltaSeconds,
        state.duration,
      );
      state.currentTime = nextTime;
      playerService.seek(nextTime);
    },
    onToggleFavoriteCurrent: async () => {
      if (!state.currentTrack) return;
      const added = await favoritesManager.toggle(state.currentTrack);
      showTrackChangeToast(
        state.currentTrack.title,
        added ? "Added to favorites" : "Removed from favorites",
      );
    },
    onSearch: async ({ query, type, limit }) => {
      const response = await musicService.search(query, {
        type,
        limit,
      });
      if (response.results.length === 0) {
        return { results: [], message: "No results found" };
      }
      return { results: response.results, message: null };
    },
    onPlaySearchResult: async (result: SearchResult) => {
      const outcome = await playSearchResult(result, musicService);
      if (!outcome.ok) {
        throw new Error(outcome.message);
      }
      await queueAndPlay(outcome.tracks);
    },
    onCreateMix: async (result: SearchResult) => {
      const radioSeed = radioSeedFromSearchResult(result);
      if (radioSeed) {
        const radioService = getRadioService();
        const tracks = await radioService.fetchTracksForSeed(radioSeed);
        if (tracks.length === 0) {
          return `No tracks found for ${radioSeed.name}`;
        }
        await queueAndPlay(tracks);
        state.radioIsActive = true;
        state.radioSeed = radioSeed;
        radioPhaseNotified = false;
        return `Started ${radioSeed.name} radio (${tracks.length} tracks)`;
      }

      const outcome = await createMixFromResult(result, musicService);
      if (!outcome.ok) {
        return outcome.message;
      }
      await queueAndPlay(outcome.tracks);
      return `Mix "${outcome.playlistName}" (${outcome.tracks.length} tracks)`;
    },
    onToggleFavoriteSearchResult: async (result: SearchResult) => {
      if (result.type !== "song") {
        return "Favorites only apply to songs";
      }
      const track = result.data as Track;
      const added = await favoritesManager.toggle(track);
      return added ? "Added to favorites" : "Removed from favorites";
    },
    onDownloadSearchResult: async (result: SearchResult) => {
      const downloadService = getDownloadService();
      const downloadQueue = getDownloadQueueService();

      const downloadConfig = downloadService.getConfig();
      if (!downloadConfig.enabled) {
        return "Downloads are disabled. Enable Downloads in Settings.";
      }

      try {
        const target = await downloadService.resolveSearchTarget(result);
        if (target.tracks.length === 0) {
          return `No tracks found for "${target.name}".`;
        }

        const { queuePosition } = await downloadQueue.enqueue(
          target.name,
          target.tracks,
        );
        const message = formatDownloadQueuedMessage({
          name: target.name,
          trackCount: target.tracks.length,
          queuePosition,
        });
        showTrackChangeToast("Download", message);
        return message;
      } catch (error) {
        return error instanceof Error
          ? error.message
          : "Failed to queue download.";
      }
    },
    getSavedPlaylists: () => loadPlaylists(),
    getFavoriteTracks: () => favoritesManager.getAllTracks(),
    getRecentFavorites: () => favoritesManager.getRecentTracks(8),
    onPlaySavedPlaylist: async (playlist: Playlist) => {
      if (playlist.tracks.length === 0) {
        throw new Error(`No tracks in "${playlist.name}"`);
      }
      await queueAndPlay(playlist.tracks);
    },
    onPlayFavoriteTrack: async (track: Track) => {
      await queueAndPlay([track]);
    },
    onPlayAllFavorites: async () => {
      const favorites = favoritesManager.getAllTracks();
      if (favorites.length === 0) {
        return "No favorites yet — press F while playing";
      }
      await queueAndPlay(favorites);
      return null;
    },
    onPlayRandomFavorite: async () => {
      const favorites = favoritesManager.getAllTracks();
      if (favorites.length === 0) {
        return "No favorites yet — press F while playing";
      }
      const startIndex = resolveRandomFavoriteStartIndex(favorites.length);
      await queueAndPlay(favorites, startIndex);
      return null;
    },
    isAccountSignedIn: () => getAuthService().getStatus().loggedIn,
    onLoadAccountLibrary: async () => musicService.getAccountLibrary(),
    onPlayAccountPlaylist: async (playlistId: string) => {
      const loaded = await musicService.getPlaylist(playlistId);
      if (loaded.tracks.length === 0) {
        throw new Error(`No tracks in "${loaded.name}"`);
      }
      await queueAndPlay(loaded.tracks);
    },
    onPlayRadioStation: async (station: RadioStation) => {
      await playRadioStream(station);
    },
    onToggleRecording: async () => {
      const station =
        state.playbackMode === "stream" ? state.currentStation : null;
      const message = await toggleCurrentStreamRecording(station);
      if (config.get("notifications") ?? false) {
        showTrackChangeToast("Recording", message);
      }
      return message;
    },
    onPlayDiscoveryRadio: async () => {
      const radioService = getRadioService();
      const seed: RadioSeed = DISCOVERY_RADIO_SEED;
      const tracks = await radioService.fetchTracksForSeed(seed);
      if (tracks.length === 0) {
        return "No discovery tracks found";
      }
      state.playbackMode = "youtube";
      state.currentStation = null;
      state.streamNowPlaying = null;
      state.radioIsActive = true;
      state.radioSeed = seed;
      state.autoplay = true;
      await queueAndPlay(tracks);
      updateTrayIcon("Discovery Queue");
      return `Discovery Queue (${tracks.length} tracks)`;
    },
    onPlayMoodRadio: async (moodId: string) => {
      const { BUILTIN_MOODS } = await import("../data/builtin-moods.ts");
      const mood = BUILTIN_MOODS.find(m => m.id === moodId);
      if (!mood) {
        return `Mood "${moodId}" not found`;
      }

      const radioService = getRadioService();
      const seed: RadioSeed = {
        type: "mood",
        id: mood.id,
        name: mood.name,
      };
      const tracks = await radioService.fetchTracksForSeed(seed);

      if (tracks.length === 0) {
        return `No tracks found for mood "${mood.name}"`;
      }

      state.playbackMode = "youtube";
      state.currentStation = null;
      state.streamNowPlaying = null;
      state.currentTrack = null;
      state.queue = tracks;
      state.queueIndex = 0;
      state.explicitQueueLength = tracks.length;
      state.radioIsActive = true;
      state.radioSeed = seed;
      state.autoplay = true;
      state.currentTime = 0;
      state.duration = 0;
      fetchedForVideoId = null;
      waitingForAutoplayAtQueueEnd = false;
      radioPhaseNotified = false;

      const notificationsEnabled = config.get("notifications") ?? false;
      isAdvancing = true;
      beginAdvanceGrace();

      const firstTrack = tracks[0]!;
      const streamUrl = await getMusicService().getStreamUrl(
        firstTrack.videoId,
      );

      await playerService.play(streamUrl, {
        ...getPlaybackOptions(state.volume),
        trackId: firstTrack.videoId,
      });
      playerService.resume();
      state.isPlaying = true;
      updateTrayIcon(`${mood.name} Radio`);

      if (notificationsEnabled) {
        showTrackChangeToast(
          firstTrack.title,
          firstTrack.artists[0]?.name ?? "",
        );
      }

      return null;
    },
    onRemoveFavoriteTrack: async (track: Track) => {
      await favoritesManager.remove(track.videoId);
      return "Removed from favorites";
    },
    onAddTrackToPlaylist: async (playlistId: string, track: Track) => {
      const result = addTrackToSavedPlaylist(playlistId, track);
      if (result === "missing") {
        throw new Error("Playlist not found");
      }
      if (result === "duplicate") {
        return "Track already in playlist";
      }
      const playlist = loadPlaylists().find(
        item => item.playlistId === playlistId,
      );
      return playlist ? `Added to "${playlist.name}"` : "Added to playlist";
    },
    onRemoveTrackFromPlaylist: async (
      playlistId: string,
      trackIndex: number,
    ) => {
      const removed = removeTrackFromSavedPlaylist(playlistId, trackIndex);
      if (!removed) {
        throw new Error("Failed to remove track");
      }
      return "Track removed";
    },
    onAddCurrentTrackToPlaylist: async (playlistId: string) => {
      const currentTrack = state.currentTrack;
      if (!currentTrack) {
        throw new Error("Nothing playing — start playback first");
      }
      const result = addTrackToSavedPlaylist(playlistId, currentTrack);
      if (result === "missing") {
        throw new Error("Playlist not found");
      }
      if (result === "duplicate") {
        return "Current track already in playlist";
      }
      const playlist = loadPlaylists().find(
        item => item.playlistId === playlistId,
      );
      return playlist
        ? `Added "${currentTrack.title}" to "${playlist.name}"`
        : "Track added";
    },
    onToggleShuffle: () => {
      const enabled = toggleShuffle(state);
      showTrackChangeToast("Shuffle", enabled ? "On" : "Off");
      persistImmersivePlayerState();
    },
    onToggleRepeat: () => {
      const mode = cycleRepeat(state);
      showTrackChangeToast("Repeat", formatRepeatLabel(mode));
      persistImmersivePlayerState();
    },
    onToggleAutoplay: () => {
      const enabled = toggleAutoplay(state);
      fetchedForVideoId = null;
      autoplayFailedCycles = 0;
      if (enabled) {
        void runAutoplayTick();
      }
      showTrackChangeToast("Autoplay", enabled ? "On" : "Off");
      persistImmersivePlayerState();
    },
    getSettingsRows: () => buildImmersiveSettingsRows(config),
    getSettingsTextDraft: (field: SettingsTextField) =>
      getSettingsTextDraft(config, field),
    onSettingsCycle: index =>
      cycleImmersiveSetting(config, index, {
        sleepTimer: sleepTimerState,
        onSleepTimerExpire: () => {
          void playerService.pause();
          state.isPlaying = false;
          sleepTimerState.lastPreset = null;
        },
        fadeHooks: {
          onFadeStart: () => state.volume,
          onFadeTick: volume => {
            playerService.setVolume(volume);
          },
          onFadeEnd: () => {
            playerService.setVolume(state.volume);
          },
        },
      }),
    onSettingsTextSave: (field, value) =>
      saveSettingsTextField(config, field, value),
  });

  await engine.start();

  let playbackStarted = false;
  if (state.currentTrack) {
    playbackStarted = await tryReattachBackgroundPlayback(
      state,
      playerService,
      config,
      waitForTimePos,
    );
  }

  if (startPlaying && state.currentTrack && !playbackStarted) {
    const resumeSeconds = getResumeOffsetSeconds(
      savedProgress,
      state.duration > 0 ? state.duration : state.currentTrack.duration,
    );
    await playTrackAtIndex(state.queueIndex, resumeSeconds);
  }
}
