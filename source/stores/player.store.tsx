// Player store - manages player state
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useReducer,
  useRef,
} from "react";

import { getDiscordRpcService } from "../services/discord/discord-rpc.service.ts";
import { setCurrentStreamStation } from "../services/download/current-stream.ts";
import { getDownloadService } from "../services/download/download.service.ts";
import { logger } from "../services/logger/logger.service.ts";
import { getMprisService } from "../services/mpris/mpris.service.ts";
import { getNotificationService } from "../services/notification/notification.service.ts";
import {
  loadPlayerState,
  savePlayerState,
  savePlayerStateSync,
} from "../services/player-state/player-state.service.ts";
import {
  buildAutoplaySeedPlan,
  mergeSuggestionTracksForAutoplay,
  recordSessionTrack,
  shouldLoopExplicitQueue,
  shouldPrefetchAutoplay,
  shouldResumeAfterPrefetch,
} from "../services/player/autoplay-coordinator.ts";
import {
  ADVANCE_GRACE_MS,
  PLAYBACK_STALL_MS,
  shouldApplyMpvPauseSync,
  shouldDebounceAdvance,
} from "../services/player/mpv-event-policy.ts";
import {
  advanceInPlaybackOrder,
  appendIndexToPlaybackOrder,
  hasNextInPlaybackOrder,
  previousInPlaybackOrder,
  removeIndexFromPlaybackOrder,
  resolvePlaybackOrder,
} from "../services/player/playback-order.ts";
import { getPlayerService } from "../services/player/player.service.ts";
import { getResumeOffsetSeconds } from "../services/player/resume-offset.ts";
import {
  formatPlaybackErrorMessage,
  isYouTubeBotCheckError,
} from "../services/player/ytdl-cookies.ts";
import { recordRadioStationPlay } from "../services/radio-stations/radio-station-history.service.ts";
import { getRadioService } from "../services/radio/radio.service.ts";
import { getScrobblingService } from "../services/scrobbling/scrobbling.service.ts";
import { getWebServerManager } from "../services/web/web-server-manager.ts";
import { getWebStreamingService } from "../services/web/web-streaming.service.ts";
import type { PlayerAction, PlayerState } from "../types/player.types.ts";
import type { RadioSeed } from "../types/radio.types.ts";

const initialState: PlayerState = {
  currentTrack: null,
  isPlaying: false,
  volume: 70,
  speed: 1.0,
  progress: 0,
  duration: 0,
  queue: [],
  queuePosition: 0,
  playbackOrder: null,
  repeat: "off",
  shuffle: false,
  autoplay: true,
  isLoading: false,
  error: null,
  playRequestId: 0,
  abLoop: { a: null, b: null },
  subtitle: null,
  radioIsActive: false,
  radioSeed: null,
  explicitQueueLength: 0,
  playbackMode: "youtube",
  currentStation: null,
  streamNowPlaying: null,
  mediaSource: null,
  resumeOffsetSeconds: 0,
};

let inkSessionHistory: string[] = [];
let inkHistorySeedCursor = 0;

// Get player service instance
const playerService = getPlayerService();

export function playerReducer(
  state: PlayerState,
  action: PlayerAction,
): PlayerState {
  switch (action.category) {
    case "PLAY":
      return {
        ...state,
        playbackMode: "youtube",
        currentStation: null,
        streamNowPlaying: null,
        mediaSource: null,
        currentTrack: action.track,
        isPlaying: true,
        isLoading: true,
        progress: 0,
        resumeOffsetSeconds: 0,
        error: null,
        playRequestId: state.playRequestId + 1,
        explicitQueueLength:
          state.queue.length > 0 ? state.explicitQueueLength || 1 : 1,
      };

    case "PAUSE": {
      logger.debug("PlayerReducer", "PAUSE action received", {
        stack: new Error().stack,
        isPlayingBefore: state.isPlaying,
      });
      return { ...state, isPlaying: false };
    }

    case "RESUME": {
      logger.debug("PlayerReducer", "RESUME action received", {
        stack: new Error().stack,
        isPlayingBefore: state.isPlaying,
      });
      return { ...state, isPlaying: true };
    }

    case "TOGGLE_PLAY_PAUSE":
      return { ...state, isPlaying: !state.isPlaying };

    case "STOP":
      logger.debug("PlayerReducer", "STOP action received", {
        stack: new Error().stack,
      });
      return {
        ...state,
        isPlaying: false,
        progress: 0,
        currentTrack: null,
        playbackMode: "youtube",
        currentStation: null,
        streamNowPlaying: null,
        mediaSource: null,
        resumeOffsetSeconds: 0,
      };

    case "NEXT": {
      if (state.queue.length === 0) return state;

      const shouldLoop = shouldLoopExplicitQueue({
        autoplay: state.autoplay,
        repeat: state.repeat,
      });
      const advanced = advanceInPlaybackOrder({
        queueLength: state.queue.length,
        queueIndex: state.queuePosition,
        playbackOrder: state.playbackOrder,
        shuffle: state.shuffle,
        shouldLoop,
      });
      if (!advanced.advanced) {
        return state;
      }
      return {
        ...state,
        queuePosition: advanced.queueIndex,
        playbackOrder: advanced.playbackOrder,
        currentTrack: state.queue[advanced.queueIndex] ?? null,
        isPlaying: true,
        progress: 0,
        resumeOffsetSeconds: 0,
        playRequestId: state.playRequestId + 1,
      };
    }

    case "PREVIOUS": {
      if (state.progress > 3) {
        playerService.seek(0);
        return {
          ...state,
          progress: 0,
          resumeOffsetSeconds: 0,
          playRequestId: state.playRequestId + 1,
        };
      }
      if (state.queue.length === 0) {
        return state;
      }
      const previous = previousInPlaybackOrder({
        queueLength: state.queue.length,
        queueIndex: state.queuePosition,
        playbackOrder: state.playbackOrder,
        shuffle: state.shuffle,
      });
      if (!previous.advanced && previous.queueIndex === state.queuePosition) {
        return state;
      }
      return {
        ...state,
        queuePosition: previous.queueIndex,
        playbackOrder: previous.playbackOrder,
        currentTrack: state.queue[previous.queueIndex] ?? null,
        progress: 0,
        resumeOffsetSeconds: 0,
        playRequestId: state.playRequestId + 1,
      };
    }

    case "SEEK": {
      const position = Math.max(
        0,
        Math.min(action.position, state.duration || action.position),
      );
      playerService.seek(position);
      const resumeOffsetSeconds =
        state.resumeOffsetSeconds && state.resumeOffsetSeconds > 0
          ? getResumeOffsetSeconds(
              position,
              state.duration > 0
                ? state.duration
                : state.currentTrack?.duration,
            )
          : state.resumeOffsetSeconds;
      return {
        ...state,
        progress: position,
        resumeOffsetSeconds,
      };
    }

    case "SET_VOLUME": {
      const newVolume = Math.max(0, Math.min(100, action.volume));
      playerService.setVolume(newVolume);
      return { ...state, volume: newVolume };
    }

    case "VOLUME_UP": {
      const newVolume = Math.min(100, state.volume + 10);
      logger.debug("PlayerReducer", "VOLUME_UP", {
        oldVolume: state.volume,
        newVolume,
      });
      playerService.setVolume(newVolume);
      return { ...state, volume: newVolume };
    }

    case "VOLUME_DOWN": {
      const newVolume = Math.max(0, state.volume - 10);
      logger.debug("PlayerReducer", "VOLUME_DOWN", {
        oldVolume: state.volume,
        newVolume,
      });
      playerService.setVolume(newVolume);
      return { ...state, volume: newVolume };
    }

    case "VOLUME_FINE_UP": {
      const newVolume = Math.min(100, state.volume + 1);
      playerService.setVolume(newVolume);
      return { ...state, volume: newVolume };
    }

    case "VOLUME_FINE_DOWN": {
      const newVolume = Math.max(0, state.volume - 1);
      playerService.setVolume(newVolume);
      return { ...state, volume: newVolume };
    }

    case "TOGGLE_SHUFFLE": {
      const shuffle = !state.shuffle;
      return {
        ...state,
        shuffle,
        playbackOrder: resolvePlaybackOrder(
          shuffle,
          state.queue.length,
          state.queuePosition,
        ),
      };
    }

    case "TOGGLE_AUTOPLAY":
      return { ...state, autoplay: !state.autoplay };

    case "TOGGLE_REPEAT": {
      const repeatModes: Array<"off" | "all" | "one"> = ["off", "all", "one"];
      const currentIndex = repeatModes.indexOf(state.repeat);
      const nextRepeat: "off" | "all" | "one" =
        repeatModes[(currentIndex + 1) % 3] ?? "off";
      return { ...state, repeat: nextRepeat };
    }

    case "SET_QUEUE":
      return {
        ...state,
        queue: action.queue,
        queuePosition: 0,
        explicitQueueLength: action.queue.length,
        playbackOrder: resolvePlaybackOrder(
          state.shuffle,
          action.queue.length,
          0,
        ),
      };

    case "PLAY_QUEUE": {
      const position = Math.max(
        0,
        Math.min(
          action.position ?? 0,
          action.queue.length === 0 ? 0 : action.queue.length - 1,
        ),
      );
      return {
        ...state,
        playbackMode: "youtube",
        currentStation: null,
        streamNowPlaying: null,
        mediaSource: null,
        queue: action.queue,
        queuePosition: position,
        explicitQueueLength: action.queue.length,
        playbackOrder: resolvePlaybackOrder(
          state.shuffle,
          action.queue.length,
          position,
        ),
        currentTrack: action.queue[position] ?? action.track,
        isPlaying: true,
        isLoading: true,
        progress: 0,
        resumeOffsetSeconds: 0,
        error: null,
        playRequestId: state.playRequestId + 1,
      };
    }

    case "ADD_TO_QUEUE": {
      const newQueue = [...state.queue, action.track];
      const newIndex = newQueue.length - 1;
      return {
        ...state,
        queue: newQueue,
        explicitQueueLength:
          (state.explicitQueueLength ?? state.queue.length) + 1,
        playbackOrder: appendIndexToPlaybackOrder(
          state.playbackOrder,
          newIndex,
          state.shuffle,
          newQueue.length,
          state.queuePosition,
        ),
      };
    }

    case "PLAY_NEXT": {
      const insertAt = Math.min(state.queuePosition + 1, state.queue.length);
      const newQueue = [...state.queue];
      newQueue.splice(insertAt, 0, action.track);
      const explicitBase = state.explicitQueueLength ?? state.queue.length;
      const explicitQueueLength =
        insertAt <= explicitBase ? explicitBase + 1 : explicitBase;
      let playbackOrder = state.playbackOrder;
      if (state.shuffle && newQueue.length > 1) {
        // Rebuild so inserted track sits after the current position in order.
        playbackOrder = resolvePlaybackOrder(
          true,
          newQueue.length,
          state.queuePosition,
        );
      } else {
        playbackOrder = null;
      }
      return {
        ...state,
        queue: newQueue,
        explicitQueueLength,
        playbackOrder,
      };
    }

    case "REMOVE_FROM_QUEUE": {
      const newQueue = [...state.queue];
      newQueue.splice(action.index, 1);
      let queuePosition = state.queuePosition;
      if (action.index < state.queuePosition) {
        queuePosition -= 1;
      } else if (action.index === state.queuePosition) {
        queuePosition = Math.min(queuePosition, newQueue.length - 1);
        if (queuePosition < 0) {
          queuePosition = 0;
        }
      }
      const currentTrack = newQueue[queuePosition] ?? null;
      const playbackOrder = state.shuffle
        ? removeIndexFromPlaybackOrder(state.playbackOrder, action.index)
        : null;
      return {
        ...state,
        queue: newQueue,
        queuePosition,
        currentTrack,
        playbackOrder,
        resumeOffsetSeconds:
          action.index === state.queuePosition ? 0 : state.resumeOffsetSeconds,
        playRequestId:
          action.index === state.queuePosition
            ? state.playRequestId + 1
            : state.playRequestId,
      };
    }

    case "CLEAR_QUEUE":
      return {
        ...state,
        queue: [],
        queuePosition: 0,
        playbackOrder: null,
        isPlaying: false,
      };

    case "SET_QUEUE_POSITION":
      if (action.position >= 0 && action.position < state.queue.length) {
        return {
          ...state,
          queuePosition: action.position,
          currentTrack: state.queue[action.position] ?? null,
          progress: 0,
          resumeOffsetSeconds: 0,
          playRequestId: state.playRequestId + 1,
        };
      }
      return state;

    case "UPDATE_PROGRESS": {
      // Clamp progress to valid range
      const clampedProgress = Math.max(
        0,
        Math.min(action.progress, state.duration || action.progress),
      );
      return { ...state, progress: clampedProgress };
    }

    case "SET_DURATION":
      return { ...state, duration: action.duration };

    case "TICK":
      if (state.isPlaying && state.duration > 0) {
        const newProgress = state.progress + 1;
        if (newProgress >= state.duration) {
          return { ...state, progress: state.duration };
        }
        return { ...state, progress: newProgress };
      }
      return state;

    case "SET_LOADING":
      return { ...state, isLoading: action.loading };

    case "SET_MEDIA_SOURCE":
      return { ...state, mediaSource: action.mediaSource };

    case "SET_ERROR":
      // Only force paused on a real error — clearing (`null`) must not flip
      // isPlaying or the UI can show paused while orphan mpv keeps playing.
      return {
        ...state,
        error: action.error,
        isLoading: false,
        ...(action.error ? { isPlaying: false } : {}),
      };

    case "SET_SPEED": {
      const clampedSpeed = Math.max(0.25, Math.min(4.0, action.speed));
      playerService.setSpeed(clampedSpeed);
      return { ...state, speed: clampedSpeed };
    }

    case "SET_AB_LOOP": {
      playerService.setABLoop(action.a, action.b);
      return { ...state, abLoop: { a: action.a, b: action.b } };
    }

    case "SET_SUBTITLE":
      return { ...state, subtitle: action.subtitle };

    case "START_RADIO":
      return {
        ...state,
        radioIsActive: true,
        radioSeed: action.seed,
        autoplay: true,
      };

    case "STOP_RADIO":
      return {
        ...state,
        radioIsActive: false,
        radioSeed: null,
      };

    case "PLAY_STREAM":
      return {
        ...state,
        playbackMode: "stream",
        currentStation: action.station,
        streamNowPlaying: null,
        mediaSource: null,
        currentTrack: null,
        queue: [],
        queuePosition: 0,
        explicitQueueLength: 0,
        radioIsActive: false,
        radioSeed: null,
        autoplay: false,
        isPlaying: true,
        progress: 0,
        duration: 0,
        resumeOffsetSeconds: 0,
        error: null,
        playRequestId: state.playRequestId + 1,
      };

    case "SET_STREAM_NOW_PLAYING":
      return {
        ...state,
        streamNowPlaying: action.streamNowPlaying,
      };

    case "RESTORE_STATE": {
      const hasMedia =
        (action.currentTrack !== null && action.currentTrack !== undefined) ||
        (action.currentStation !== null && action.currentStation !== undefined);
      const shouldStartPlayback = action.startPlayback === true && hasMedia;

      const playbackMode = action.playbackMode ?? "youtube";
      const restoredDuration =
        playbackMode === "stream"
          ? 0
          : action.currentTrack?.duration && action.currentTrack.duration > 0
            ? action.currentTrack.duration
            : state.duration;
      const resumeOffsetSeconds =
        playbackMode === "stream"
          ? 0
          : getResumeOffsetSeconds(action.progress ?? 0, restoredDuration);
      logger.info("PlayerReducer", "RESTORE_STATE", {
        hasTrack: !!action.currentTrack,
        queueLength: action.queue.length,
        playbackMode,
        hasStation: !!action.currentStation,
        autoplay: action.autoplay,
        startPlayback: action.startPlayback,
        shouldStartPlayback,
        progress: action.progress ?? 0,
      });
      return {
        ...state,
        currentTrack: action.currentTrack,
        queue: action.queue,
        queuePosition: action.queuePosition,
        shuffle: action.shuffle,
        repeat: action.repeat,
        autoplay: action.autoplay ?? true,
        explicitQueueLength: action.explicitQueueLength ?? action.queue.length,
        playbackOrder: resolvePlaybackOrder(
          action.shuffle,
          action.queue.length,
          action.queuePosition,
        ),
        isPlaying: shouldStartPlayback,
        progress: action.progress ?? 0,
        duration: restoredDuration,
        resumeOffsetSeconds,
        abLoop: { a: null, b: null },
        playbackMode,
        currentStation: action.currentStation ?? null,
        streamNowPlaying: null,
        radioIsActive: action.radioIsActive ?? false,
        radioSeed: action.radioSeed ?? null,
      };
    }

    default:
      return state;
  }
}

import type { Track } from "../types/youtube-music.types.ts";

type PlayerContextValue = {
  state: PlayerState;
  dispatch: (action: PlayerAction) => void;
  play: (track: Track) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  next: () => void;
  previous: () => void;
  seek: (position: number) => void;
  setVolume: (volume: number) => void;
  volumeUp: () => void;
  volumeDown: () => void;
  volumeFineUp: () => void;
  volumeFineDown: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  toggleAutoplay: () => void;
  setQueue: (queue: Track[]) => void;
  playQueue: (queue: Track[], track: Track, position?: number) => void;
  addToQueue: (track: Track) => void;
  playNext: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  setQueuePosition: (position: number) => void;
  setSpeed: (speed: number) => void;
  speedUp: () => void;
  speedDown: () => void;
  setABLoop: (a: number | null, b: number | null) => void;
  startRadio: (seed: RadioSeed) => void;
  stopRadio: () => void;
};

import { useMemo } from "react";

import { getConfigService } from "../services/config/config.service.ts";
import { getMusicService } from "../services/youtube-music/api.ts";
import {
  getYtDlpStreamUrl,
  invalidateCachedStreamUrl,
} from "../services/youtube-music/ytdlp-stream-url.ts";
import { resolveTrackPlayUrl } from "../utils/local-track.ts";
import { nextSeekPosition } from "../utils/seek.ts";

const PlayerContext = createContext<PlayerContextValue | null>(null);

function PlayerManager() {
  const { state, dispatch, next } = usePlayer();
  const progressIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const musicService = getMusicService();
  const playerService = getPlayerService();
  const progressRef = useRef(state.progress);
  const durationRef = useRef(state.duration);

  useEffect(() => {
    progressRef.current = state.progress;
    durationRef.current = state.duration;
  }, [state.progress, state.duration]);

  // Initialize MPRIS (Linux only, no-ops on other platforms)
  useEffect(() => {
    void getMprisService().initialize({
      onPlay: () => dispatch({ category: "RESUME" }),
      onPause: () => dispatch({ category: "PAUSE" }),
      onPlayPause: (): void => {
        dispatch({ category: "TOGGLE_PLAY_PAUSE" });
      },
      onNext: () => dispatch({ category: "NEXT" }),
      onPrevious: () => dispatch({ category: "PREVIOUS" }),
      onSeek: (offsetMicroseconds: number) => {
        dispatch({
          category: "SEEK",
          position: nextSeekPosition(
            progressRef.current,
            offsetMicroseconds / 1_000_000,
            durationRef.current,
          ),
        });
      },
      onSeekTo: (positionMicroseconds: number) => {
        dispatch({
          category: "SEEK",
          position: nextSeekPosition(
            0,
            positionMicroseconds / 1_000_000,
            durationRef.current,
          ),
        });
      },
    });
  }, [dispatch]);

  // Register event handler for mpv IPC events
  const eofTimestampRef = useRef(0);
  const playbackModeRef = useRef(state.playbackMode);
  const lastAutoNextRef = useRef(0);
  const currentVideoIdForEventsRef = useRef<string | undefined>(undefined);
  const isPlayingRef = useRef(state.isPlaying);
  const lastProgressAtRef = useRef(0);
  const ipcReconnectAttemptRef = useRef(0);
  const loadingStartedAtRef = useRef(0);
  const isAdvancingRef = useRef(false);
  const advanceGraceUntilRef = useRef(0);
  const waitingForAutoplayAtQueueEndRef = useRef(false);
  const isFetchingAutoplayRef = useRef(false);
  const autoplayEnabledRef = useRef(state.autoplay);
  const queueLengthRef = useRef(state.queue.length);
  const queuePositionRef = useRef(state.queuePosition);

  const beginAdvanceGrace = (): void => {
    advanceGraceUntilRef.current = Date.now() + ADVANCE_GRACE_MS;
  };

  const clearAdvanceGrace = (): void => {
    advanceGraceUntilRef.current = 0;
    isAdvancingRef.current = false;
  };

  useEffect(() => {
    playbackModeRef.current = state.playbackMode;
  }, [state.playbackMode]);

  useEffect(() => {
    autoplayEnabledRef.current = state.autoplay;
  }, [state.autoplay]);

  const queueRef = useRef(state.queue);
  const currentTrackRef = useRef(state.currentTrack);
  const mediaSourceRef = useRef(state.mediaSource);
  const selfHealedVideoIdsRef = useRef(new Set<string>());
  useEffect(() => {
    queueRef.current = state.queue;
    queueLengthRef.current = state.queue.length;
    queuePositionRef.current = state.queuePosition;
  }, [state.queue, state.queuePosition]);

  useEffect(() => {
    currentTrackRef.current = state.currentTrack;
  }, [state.currentTrack]);

  useEffect(() => {
    mediaSourceRef.current = state.mediaSource;
  }, [state.mediaSource]);

  useEffect(() => {
    isPlayingRef.current = state.isPlaying;
    if (state.isPlaying && lastProgressAtRef.current === 0) {
      lastProgressAtRef.current = Date.now();
    }
  }, [state.isPlaying]);

  // Sync ref outside of render via effect so the event handler always sees the latest videoId.
  // Drop self-heal marks only when the track changes so a healed song cannot
  // re-enter the heal loop on the next no-progress EOF.
  useEffect(() => {
    const nextId = state.currentTrack?.videoId;
    const previousId = currentVideoIdForEventsRef.current;
    if (previousId && previousId !== nextId) {
      selfHealedVideoIdsRef.current.delete(previousId);
    }
    currentVideoIdForEventsRef.current = nextId;
  });

  useEffect(() => {
    let lastProgressUpdate = 0;
    const PROGRESS_THROTTLE_MS = 1000; // Update progress max once per second
    // Track whether the current track received any progress events.
    // If EOF fires without any progress, the track was unavailable/failed.
    let hasProgress = false;

    const attemptIpcRecover = async (): Promise<void> => {
      ipcReconnectAttemptRef.current += 1;
      const attempt = ipcReconnectAttemptRef.current;
      logger.warn("PlayerManager", "Recovering from IPC disconnect", {
        attempt,
      });
      const reconnected = await playerService.tryReconnectIpc();
      if (attempt !== ipcReconnectAttemptRef.current) {
        return;
      }
      if (reconnected) {
        lastProgressAtRef.current = Date.now();
        if (isPlayingRef.current) {
          await playerService.resume();
          dispatch({ category: "RESUME" });
        }
        dispatch({ category: "SET_ERROR", error: null });
        return;
      }

      dispatch({
        category: "SET_ERROR",
        error: "Lost connection to mpv — press Space to resume",
      });
    };

    playerService.onEvent(event => {
      // Log all events at debug level to trace volume-pause correlation
      if (event.paused !== undefined || event.eof !== undefined) {
        logger.debug("PlayerManager", "Player event received", {
          paused: event.paused,
          eof: event.eof,
          currentVolume: playerService.getVolume(),
          isPlaying: playerService.isCurrentlyPlaying(),
        });
      }

      if (event.ipcDisconnected) {
        // Killing the previous mpv during a track transition often drops the
        // pipe; do not clear isPlaying or the new playRequestId aborts.
        if (
          isAdvancingRef.current ||
          loadingStartedAtRef.current > 0 ||
          Date.now() < advanceGraceUntilRef.current
        ) {
          logger.debug(
            "PlayerManager",
            "Ignoring IPC disconnect during track transition",
          );
          return;
        }
        void attemptIpcRecover();
        return;
      }

      if (event.duration !== undefined) {
        dispatch({ category: "SET_DURATION", duration: event.duration });
      }

      if (event.timePos !== undefined) {
        hasProgress = true;
        lastProgressAtRef.current = Date.now();
        if (event.timePos > 0) {
          if (loadingStartedAtRef.current > 0) {
            loadingStartedAtRef.current = 0;
          }
          if (advanceGraceUntilRef.current > 0) {
            clearAdvanceGrace();
          }
        }
        // Throttle progress updates to reduce re-renders
        const now = Date.now();
        if (now - lastProgressUpdate >= PROGRESS_THROTTLE_MS) {
          dispatch({ category: "UPDATE_PROGRESS", progress: event.timePos });
          lastProgressUpdate = now;
        }
      }

      if (event.eof) {
        if (playbackModeRef.current === "stream") {
          return;
        }

        // An advance is already in flight (autoplay preload or a previous
        // EOF): the current mpv still holds the old file, so this event
        // must not advance the queue a second time. Allow no-progress EOF
        // through when a load is active so self-heal can refresh a dead URL.
        if (
          isAdvancingRef.current &&
          (hasProgress || loadingStartedAtRef.current === 0)
        ) {
          logger.debug(
            "PlayerManager",
            "Ignoring EOF while advance is in flight",
            { videoId: currentVideoIdForEventsRef.current },
          );
          eofTimestampRef.current = Date.now();
          hasProgress = false;
          return;
        }

        const now = Date.now();
        eofTimestampRef.current = now;

        if (hasProgress) {
          if (shouldDebounceAdvance(lastAutoNextRef.current, now)) {
            return;
          }

          const atQueueEnd =
            queueLengthRef.current > 0 &&
            queuePositionRef.current >= queueLengthRef.current - 1;

          if (atQueueEnd && autoplayEnabledRef.current) {
            waitingForAutoplayAtQueueEndRef.current = true;
            beginAdvanceGrace();
          } else {
            waitingForAutoplayAtQueueEndRef.current = false;
            isAdvancingRef.current = true;
            beginAdvanceGrace();
          }

          next();
          lastAutoNextRef.current = now;
        } else {
          logger.warn(
            "PlayerManager",
            "EOF without progress — track may be unavailable",
            {
              videoId: currentVideoIdForEventsRef.current,
            },
          );

          const failedId = currentVideoIdForEventsRef.current;
          const failedTrack = currentTrackRef.current;
          if (failedId) {
            // The signed URL may have expired or been revoked before its
            // nominal expiry; never reuse it for the next attempt.
            invalidateCachedStreamUrl(failedId);
          }
          const canSelfHeal =
            Boolean(failedId) &&
            failedTrack?.videoId === failedId &&
            mediaSourceRef.current !== "local" &&
            !selfHealedVideoIdsRef.current.has(failedId!);

          if (canSelfHeal) {
            selfHealedVideoIdsRef.current.add(failedId!);
            logger.warn(
              "PlayerManager",
              "Retrying track with a fresh stream URL",
              { videoId: failedId },
            );
            dispatch({ category: "PLAY", track: failedTrack! });
            hasProgress = false;
            return;
          }

          dispatch({
            category: "SET_ERROR",
            error: "Track unavailable or failed to play",
          });
        }

        hasProgress = false;
      }

      if (event.paused !== undefined) {
        if (waitingForAutoplayAtQueueEndRef.current && event.paused) {
          return;
        }

        if (
          !shouldApplyMpvPauseSync({
            paused: event.paused,
            isAdvancing: isAdvancingRef.current,
            eofTimestamp: eofTimestampRef.current,
            advanceGraceUntil: advanceGraceUntilRef.current,
            isFetchingAutoplay: isFetchingAutoplayRef.current,
            waitingForAutoplayAtQueueEnd:
              waitingForAutoplayAtQueueEndRef.current,
            loadingStartedAt: loadingStartedAtRef.current,
          })
        ) {
          logger.debug("PlayerManager", "Pause suppressed (EOF or advancing)", {
            timeSinceEofMs: Date.now() - eofTimestampRef.current,
          });
          return;
        }

        if (event.paused) {
          logger.debug("PlayerManager", "Dispatching PAUSE action from event");
          dispatch({ category: "PAUSE" });
        } else {
          logger.debug("PlayerManager", "Dispatching RESUME action from event");
          dispatch({ category: "RESUME" });
        }
      }

      if (event.subtitle !== undefined) {
        dispatch({ category: "SET_SUBTITLE", subtitle: event.subtitle });
      }

      if (event.streamMetadata !== undefined) {
        if (playbackModeRef.current === "stream") {
          dispatch({
            category: "SET_STREAM_NOW_PLAYING",
            streamNowPlaying: event.streamMetadata,
          });
        }
      }
    });
  }, [playerService, dispatch, next]);

  // Recover when progress freezes while UI thinks we are playing (IPC often dropped).
  useEffect(() => {
    const stallWatchdog = setInterval(() => {
      if (!isPlayingRef.current) {
        lastProgressAtRef.current = Date.now();
        return;
      }

      if (Date.now() - lastProgressAtRef.current < PLAYBACK_STALL_MS) {
        return;
      }

      if (playerService.hasActivePlaybackSession()) {
        // Socket alive but no ticks — likely buffering; keep waiting.
        return;
      }

      if (!playerService.hasMpvProcess()) {
        dispatch({
          category: "SET_ERROR",
          error: "Playback stopped unexpectedly",
        });
        return;
      }

      logger.warn(
        "PlayerManager",
        "Progress stalled without IPC — attempting reconnect",
      );
      void playerService.tryReconnectIpc().then(async ok => {
        if (!isPlayingRef.current) {
          return;
        }
        if (ok) {
          lastProgressAtRef.current = Date.now();
          await playerService.resume();
          dispatch({ category: "SET_ERROR", error: null });
          return;
        }
        dispatch({
          category: "SET_ERROR",
          error: "Lost connection to mpv — press Space to resume",
        });
      });
    }, 1000);

    return () => {
      clearInterval(stallWatchdog);
    };
  }, [dispatch, playerService]);

  // Initialize audio on mount
  useEffect(() => {
    const config = getConfigService();
    dispatch({ category: "SET_VOLUME", volume: config.get("volume") });

    const currentInterval = progressIntervalRef.current;
    return () => {
      if (currentInterval) {
        clearInterval(currentInterval);
      }
      logger.debug(
        "PlayerProvider",
        "cleanup effect running - calling playerService.stop()",
        {
          stack: new Error().stack,
        },
      );
      playerService.stop();
    };
  }, [dispatch, playerService]);

  // Handle track changes
  const lastPlayedRequestId = useRef<number>(-1);
  useEffect(() => {
    const track = state.currentTrack;
    if (!track) {
      logger.debug("PlayerManager", "No current track");
      return;
    }

    // Guard: Don't auto-play during initial state restoration
    if (!state.isPlaying) {
      logger.info("PlayerManager", "Skipping auto-play (not playing)", {
        title: track.title,
        isPlaying: state.isPlaying,
      });
      return;
    }

    // Guard: Don't replay same track unless a new play request was explicitly dispatched
    const currentTrackId = playerService.getCurrentTrackId?.() || "";
    const isSameTrack = currentTrackId === track.videoId;
    const isNewPlayRequest =
      state.playRequestId !== lastPlayedRequestId.current;
    if (isSameTrack && !isNewPlayRequest) {
      logger.debug("PlayerManager", "Track already playing, skipping", {
        videoId: track.videoId,
      });
      return;
    }

    lastPlayedRequestId.current = state.playRequestId;
    const myRequestId = state.playRequestId;
    const startSeconds =
      state.playbackMode === "stream" ? 0 : (state.resumeOffsetSeconds ?? 0);

    // Mark transition before any await so stale pause/IPC from killing the
    // previous mpv cannot clear isPlaying and abort this request.
    isAdvancingRef.current = true;
    beginAdvanceGrace();

    logger.info("PlayerManager", "Loading track", {
      title: track.title,
      videoId: track.videoId,
    });

    const isCurrentPlayRequest = (): boolean =>
      lastPlayedRequestId.current === myRequestId;

    const loadAndPlayTrack = async () => {
      // If a detached background session exists for this exact track, reattach
      // to the still-running mpv process instead of spawning a new one.
      const config = getConfigService();
      const bgState = config.getBackgroundPlaybackState();
      const resolved = resolveTrackPlayUrl(track, {
        preferLocal: config.get("preferLocalPlayback") ?? true,
        downloadDirectory: config.get("downloadDirectory"),
        downloadFormat: config.get("downloadFormat") ?? "mp3",
      });
      let trackUrl = resolved.url;
      if (resolved.source === "youtube") {
        // mpv's ytdl_hook asks yt-dlp for metadata only, which leaves the
        // YouTube `n` challenge unsolved and makes googlevideo reply 403.
        // Resolve a signed direct URL here instead.
        try {
          trackUrl = await getYtDlpStreamUrl(track.videoId);
        } catch (error) {
          logger.warn(
            "PlayerManager",
            "Direct stream resolution failed, falling back to mpv",
            {
              videoId: track.videoId,
              error: error instanceof Error ? error.message : String(error),
            },
          );
        }
      }
      // Streaming URL resolution takes seconds; the queue may have moved on
      // meanwhile (EOF from the previous file advancing twice). Never start
      // playback for a request that is no longer current — and never clear
      // isAdvancing for a newer request that owns the transition.
      if (!isCurrentPlayRequest()) {
        logger.debug("PlayerManager", "Skipping stale playback start", {
          videoId: track.videoId,
          requestId: myRequestId,
          latestRequestId: lastPlayedRequestId.current,
        });
        return;
      }
      // Intentional user pause/stop during resolve: abort. A stale mpv pause
      // during transition is suppressed above so isPlaying stays true.
      if (!isPlayingRef.current) {
        logger.debug(
          "PlayerManager",
          "Skipping playback start after pause/stop during resolve",
          { videoId: track.videoId },
        );
        if (isCurrentPlayRequest()) {
          isAdvancingRef.current = false;
        }
        return;
      }
      dispatch({
        category: "SET_MEDIA_SOURCE",
        mediaSource: resolved.source,
      });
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
          if (!isCurrentPlayRequest()) {
            return;
          }
          config.clearBackgroundPlaybackState();
          dispatch({ category: "SET_LOADING", loading: false });
          logger.info("PlayerManager", "Reattached to background mpv session");
          return;
        } catch (error) {
          logger.warn(
            "PlayerManager",
            "Failed to reattach background session, starting fresh",
            {
              error: error instanceof Error ? error.message : String(error),
            },
          );
          config.clearBackgroundPlaybackState();
          // Fall through to normal play()
        }
      }

      if (!isCurrentPlayRequest() || !isPlayingRef.current) {
        if (isCurrentPlayRequest()) {
          isAdvancingRef.current = false;
        }
        return;
      }

      dispatch({ category: "SET_LOADING", loading: true });
      loadingStartedAtRef.current = Date.now();

      const MAX_RETRIES = 3;
      const RETRY_DELAY_MS = 1500;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        if (!isCurrentPlayRequest()) {
          return;
        }
        try {
          logger.debug("PlayerManager", "Starting playback with mpv", {
            videoId: track.videoId,
            volume: state.volume,
            attempt,
            source: resolved.source,
          });

          const config = getConfigService();
          const artists =
            track.artists?.map(a => a.name).join(", ") ?? "Unknown";

          // Fire desktop notification if enabled (only on first attempt)
          if (attempt === 1 && config.get("notifications")) {
            const notificationService = getNotificationService();
            notificationService.setEnabled(true);
            void notificationService.notifyTrackChange(track.title, artists);
          }

          // Discord Rich Presence
          if (config.get("discordRichPresence")) {
            const discord = getDiscordRpcService();
            discord.setEnabled(true);
            void discord
              .connect()
              .then(() =>
                discord.updateActivity({
                  title: track.title,
                  artist: artists,
                  startTimestamp: Date.now(),
                }),
              )
              .catch(() => {
                // Discord not available; already logged by service
              });
          }

          // MPRIS (Linux)
          const mpris = getMprisService();
          mpris.updateTrack(
            {
              title: track.title,
              artist: artists,
              duration: (track.duration ?? 0) * 1_000_000,
            },
            true,
          );

          await playerService.play(trackUrl, {
            volume: state.volume,
            speed: state.speed ?? 1,
            audioNormalization: config.get("audioNormalization") ?? false,
            proxy: config.get("proxy"),
            cookiesFile: config.get("cookiesFile"),
            cookiesFromBrowser: config.get("cookiesFromBrowser"),
            gaplessPlayback: config.get("gaplessPlayback") ?? true,
            crossfadeDuration: config.get("crossfadeDuration") ?? 0,
            equalizerPreset: config.get("equalizerPreset") ?? "flat",
            volumeFadeDuration: config.get("volumeFadeDuration") ?? 0,
            duration: track.duration,
            trackId: track.videoId,
            mpvExtraArgs: config.get("mpvExtraArgs"),
            ...(startSeconds > 0 ? { startSeconds } : {}),
          });

          if (!isCurrentPlayRequest()) {
            return;
          }

          logger.info("PlayerManager", "Playback started successfully", {
            attempt,
            source: resolved.source,
          });
          // Resolving a stream URL costs seconds (yt-dlp JS challenge).
          // Warm the next queue entry so advancing starts instantly.
          const upcoming = queueRef.current[queuePositionRef.current + 1];
          if (upcoming?.videoId) {
            void getYtDlpStreamUrl(upcoming.videoId).catch(() => {});
          }
          dispatch({ category: "SET_LOADING", loading: false });
          // Keep loadingStartedAt until first timePos > 0 so buffering
          // pause=true events after play() resolves are still suppressed.
          return; // Success
        } catch (error) {
          if (!isCurrentPlayRequest()) {
            return;
          }

          logger.error("PlayerManager", "Failed to load track", {
            error: error instanceof Error ? error.message : String(error),
            track: { title: track.title, videoId: track.videoId },
            attempt,
          });

          const errorMessage =
            error instanceof Error ? error.message : String(error);

          if (
            resolved.source === "youtube" &&
            attempt === MAX_RETRIES &&
            isYouTubeBotCheckError(errorMessage)
          ) {
            try {
              logger.info(
                "PlayerManager",
                "Bot check detected; retrying with extracted stream URL",
                { videoId: track.videoId },
              );
              const fallbackConfig = getConfigService();
              const streamUrl = await musicService.getStreamUrl(track.videoId);
              if (!isCurrentPlayRequest()) {
                return;
              }
              await playerService.play(streamUrl, {
                volume: state.volume,
                speed: state.speed ?? 1,
                audioNormalization:
                  fallbackConfig.get("audioNormalization") ?? false,
                proxy: fallbackConfig.get("proxy"),
                gaplessPlayback: fallbackConfig.get("gaplessPlayback") ?? true,
                crossfadeDuration: fallbackConfig.get("crossfadeDuration") ?? 0,
                equalizerPreset:
                  fallbackConfig.get("equalizerPreset") ?? "flat",
                volumeFadeDuration:
                  fallbackConfig.get("volumeFadeDuration") ?? 0,
                duration: track.duration,
                trackId: track.videoId,
                mpvExtraArgs: fallbackConfig.get("mpvExtraArgs"),
              });
              if (!isCurrentPlayRequest()) {
                return;
              }
              dispatch({ category: "SET_LOADING", loading: false });
              return;
            } catch (streamError) {
              if (!isCurrentPlayRequest()) {
                return;
              }
              logger.error(
                "PlayerManager",
                "Stream URL fallback after bot check failed",
                {
                  error:
                    streamError instanceof Error
                      ? streamError.message
                      : String(streamError),
                },
              );
              loadingStartedAtRef.current = 0;
              isAdvancingRef.current = false;
              dispatch({
                category: "SET_ERROR",
                error: formatPlaybackErrorMessage(error, {
                  knownYouTubeSource: resolved.source === "youtube",
                }),
              });
              return;
            }
          }

          if (resolved.source === "youtube" && attempt < MAX_RETRIES) {
            invalidateCachedStreamUrl(track.videoId);
            try {
              trackUrl = await getYtDlpStreamUrl(track.videoId);
            } catch {
              // Keep the previous URL; the retry will surface the error.
            }
            if (!isCurrentPlayRequest()) {
              return;
            }
          }

          if (attempt < MAX_RETRIES) {
            logger.info("PlayerManager", "Retrying playback", {
              attempt,
              nextAttempt: attempt + 1,
              delayMs: RETRY_DELAY_MS,
            });
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
            if (!isCurrentPlayRequest()) {
              return;
            }
          } else {
            loadingStartedAtRef.current = 0;
            isAdvancingRef.current = false;
            dispatch({
              category: "SET_ERROR",
              error: `${formatPlaybackErrorMessage(error, {
                knownYouTubeSource: resolved.source === "youtube",
              })} (after ${MAX_RETRIES} attempts)`,
            });
          }
        }
      }
    };

    void loadAndPlayTrack();
    // Note: state.volume intentionally excluded - volume changes should not restart playback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.currentTrack,
    state.isPlaying,
    state.playRequestId,
    dispatch,
    musicService,
  ]);

  useEffect(() => {
    const station = state.currentStation;
    if (state.playbackMode !== "stream" || !station) {
      return;
    }

    if (!state.isPlaying) {
      return;
    }

    const currentTrackId = playerService.getCurrentTrackId() || "";
    const isSameStation = currentTrackId === station.id;
    const isNewPlayRequest =
      state.playRequestId !== lastPlayedRequestId.current;
    if (isSameStation && !isNewPlayRequest) {
      return;
    }

    lastPlayedRequestId.current = state.playRequestId;

    const loadAndPlayStream = async () => {
      dispatch({ category: "SET_LOADING", loading: true });
      const config = getConfigService();
      const MAX_RETRIES = 3;
      const RETRY_DELAY_MS = 1500;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          await playerService.play(station.streamUrl, {
            volume: state.volume,
            speed: state.speed ?? 1,
            trackId: station.id,
            audioNormalization: config.get("audioNormalization") ?? false,
            proxy: config.get("proxy"),
            gaplessPlayback: config.get("gaplessPlayback") ?? true,
            crossfadeDuration: config.get("crossfadeDuration") ?? 0,
            equalizerPreset: config.get("equalizerPreset") ?? "flat",
            volumeFadeDuration: config.get("volumeFadeDuration") ?? 0,
            mpvExtraArgs: config.get("mpvExtraArgs"),
          });

          if (attempt === 1 && config.get("notifications")) {
            const notificationService = getNotificationService();
            notificationService.setEnabled(true);
            void notificationService.notifyTrackChange(station.name, "LIVE");
          }

          dispatch({ category: "SET_LOADING", loading: false });
          return;
        } catch (error) {
          logger.error("PlayerManager", "Failed to load radio stream", {
            error: error instanceof Error ? error.message : String(error),
            station: { id: station.id, name: station.name },
            attempt,
          });

          if (attempt < MAX_RETRIES) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
          } else {
            dispatch({
              category: "SET_ERROR",
              error:
                error instanceof Error
                  ? `${error.message} (after ${MAX_RETRIES} attempts)`
                  : "Failed to load radio stream",
            });
          }
        }
      }
    };

    void loadAndPlayStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.playbackMode,
    state.currentStation,
    state.isPlaying,
    state.playRequestId,
    dispatch,
    playerService,
  ]);

  // Handle progress tracking
  useEffect(() => {
    if (state.isPlaying && state.currentTrack) {
      const interval = setInterval(() => {
        dispatch({ category: "TICK" });
      }, 1000);

      return () => {
        clearInterval(interval);
      };
    }

    return undefined;
  }, [state.isPlaying, state.currentTrack, dispatch]);

  // Scrobble when >50% of track has been played
  const scrobbledRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      state.currentTrack &&
      state.duration > 0 &&
      state.progress / state.duration > 0.5 &&
      scrobbledRef.current !== state.currentTrack.videoId
    ) {
      scrobbledRef.current = state.currentTrack.videoId;
      const config = getConfigService();
      const scrobblingConfig = config.get("scrobbling");
      if (scrobblingConfig) {
        const scrobbler = getScrobblingService();
        scrobbler.configure(scrobblingConfig);
        const artist = state.currentTrack.artists?.[0]?.name ?? "Unknown";
        void scrobbler.scrobble({
          title: state.currentTrack.title,
          artist,
          duration: state.duration,
        });
      }
    }

    if (
      state.currentTrack &&
      scrobbledRef.current !== state.currentTrack.videoId &&
      state.progress < 1
    ) {
      // New track started — reset so we can scrobble again
      scrobbledRef.current = null;
    }
  }, [state.progress, state.duration, state.currentTrack]);

  // Handle play/pause state
  useEffect(() => {
    // Keep the MPRIS PlaybackStatus in sync, otherwise MPRIS clients keep
    // showing "Playing" after a pause and the toggle looks broken.
    getMprisService().setPlaying(state.isPlaying);

    // Identify the currently active media (track or live/radio stream) so
    // pause/resume works regardless of playback mode.
    const activeId =
      state.playbackMode === "stream"
        ? state.currentStation?.id
        : state.currentTrack?.videoId;

    if (state.isPlaying) {
      // Resume only when mpv already has this exact track/station loaded.
      // An empty service id means a new play() is in flight — do not call
      // resume() (it can restart a stale currentUrl and race the load).
      const currentTrackId = playerService.getCurrentTrackId?.() ?? "";
      logger.debug("PlayerManager", "Play/pause effect", {
        isPlaying: state.isPlaying,
        currentTrackId,
        activeId,
      });
      if (activeId && currentTrackId === activeId) {
        void playerService.resume();
      } else {
        logger.debug("PlayerManager", "Skipping resume", {
          currentTrackId,
          activeId,
        });
      }
    } else if (
      !isAdvancingRef.current &&
      loadingStartedAtRef.current === 0 &&
      (playerService.hasActivePlaybackSession() ||
        playerService.hasMpvProcess())
    ) {
      // Reconnect-capable pause — keeps UI and orphan mpv in sync on Windows.
      // Skip while a new playRequestId is loading so a stale isPlaying flip
      // cannot pause the session the track effect is about to start.
      void playerService.pause();
    }
  }, [
    state.isPlaying,
    state.currentTrack,
    state.playbackMode,
    state.currentStation,
    playerService,
  ]);

  // Handle volume changes
  useEffect(() => {
    const config = getConfigService();
    config.set("volume", state.volume);
  }, [state.volume]);

  // Handle track completion
  const autoAdvanceRef = useRef(false);
  useEffect(() => {
    // Guard: Don't advance if duration not loaded or not currently playing
    if (state.duration <= 0 || !state.isPlaying) {
      autoAdvanceRef.current = false;
      return;
    }

    // Guard: Only advance if near the very end of the track (within 2s)
    if (state.progress < state.duration - 2) {
      autoAdvanceRef.current = false;
      return;
    }

    if (state.repeat === "one") {
      dispatch({ category: "SEEK", position: 0 });
      return;
    }

    const hasNextTrack = hasNextInPlaybackOrder({
      queueLength: state.queue.length,
      queueIndex: state.queuePosition,
      playbackOrder: state.playbackOrder,
      shuffle: state.shuffle,
      shouldLoop: shouldLoopExplicitQueue({
        autoplay: state.autoplay,
        repeat: state.repeat,
      }),
    });

    if (!hasNextTrack) {
      return;
    }

    const now = Date.now();
    if (shouldDebounceAdvance(lastAutoNextRef.current, now)) {
      return;
    }

    if (!autoAdvanceRef.current) {
      autoAdvanceRef.current = true;
      lastAutoNextRef.current = now;
      isAdvancingRef.current = true;
      beginAdvanceGrace();
      dispatch({ category: "NEXT" });
    }
  }, [
    state.duration,
    state.progress,
    state.isPlaying,
    state.repeat,
    state.autoplay,
    state.queue.length,
    state.queuePosition,
    state.shuffle,
    state.playbackOrder,
    dispatch,
  ]);

  // Smart autoplay: fetch suggestions when near end of queue
  const fetchedForRef = useRef<string | null>(null);
  const lastAutoplayFetchRef = useRef<number>(0);
  const AUTOPLAY_FETCH_COOLDOWN_MS = 2000;

  useEffect(() => {
    if (state.currentTrack?.videoId) {
      inkSessionHistory = recordSessionTrack(
        inkSessionHistory,
        state.currentTrack.videoId,
      );
    }
  }, [state.currentTrack?.videoId]);

  useEffect(() => {
    const autoplayState = {
      autoplay: state.autoplay,
      isPlaying: state.isPlaying,
      repeat: state.repeat,
      shuffle: state.shuffle,
      queueLength: state.queue.length,
      queuePosition: state.queuePosition,
      currentTrackVideoId: state.currentTrack?.videoId ?? null,
      radioIsActive: state.radioIsActive,
      explicitQueueLength: state.explicitQueueLength,
    };

    if (
      !shouldPrefetchAutoplay(autoplayState, {
        fetchedForVideoId: fetchedForRef.current,
        isFetching: isFetchingAutoplayRef.current,
        waitingAtQueueEnd: waitingForAutoplayAtQueueEndRef.current,
      })
    ) {
      return;
    }

    const now = Date.now();
    if (now - lastAutoplayFetchRef.current < AUTOPLAY_FETCH_COOLDOWN_MS) {
      return;
    }
    lastAutoplayFetchRef.current = now;

    const trackId = state.currentTrack!.videoId;
    const trackTitle = state.currentTrack!.title;
    const queueLengthBefore = state.queue.length;
    const wasAtEndOfQueue = state.queuePosition >= queueLengthBefore - 1;
    const progressBefore = state.progress;
    const durationBefore = state.duration;

    isFetchingAutoplayRef.current = true;

    const runFetch = async (): Promise<void> => {
      const { seeds, nextCursor } = buildAutoplaySeedPlan(
        trackId,
        inkSessionHistory,
        inkHistorySeedCursor,
      );
      inkHistorySeedCursor = nextCursor;

      const queueIds = new Set(state.queue.map(t => t.videoId).filter(Boolean));
      const recentPlayedIds = new Set(inkSessionHistory);

      let tracksToAdd: Track[] = [];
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
          tracksToAdd = merged;
          fetchedForRef.current = seed;
          break;
        }
      }

      for (const track of tracksToAdd) {
        dispatch({ category: "ADD_TO_QUEUE", track });
      }

      if (tracksToAdd.length > 0) {
        waitingForAutoplayAtQueueEndRef.current = false;
        logger.info(
          state.radioIsActive ? "Radio" : "Autoplay",
          state.radioIsActive
            ? "Radio: added tracks"
            : "Autoplay: added suggestions",
          {
            count: tracksToAdd.length,
            basedOn: trackTitle,
            radioMode: state.radioIsActive,
          },
        );

        if (
          shouldResumeAfterPrefetch(
            wasAtEndOfQueue,
            progressBefore,
            durationBefore,
          )
        ) {
          logger.info(
            "PlayerManager",
            "Autoplay: resuming playback via freshly added suggestions",
            {
              progress: progressBefore,
              duration: durationBefore,
            },
          );
          isAdvancingRef.current = true;
          beginAdvanceGrace();
          dispatch({ category: "NEXT" });
        }
      } else {
        fetchedForRef.current = null;
      }
    };

    runFetch()
      .catch((error: unknown) => {
        fetchedForRef.current = null;
        logger.warn("PlayerManager", "Autoplay: failed to fetch suggestions", {
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        isFetchingAutoplayRef.current = false;
      });
  }, [
    state.autoplay,
    state.currentTrack,
    state.isPlaying,
    state.repeat,
    state.shuffle,
    state.queue,
    state.queuePosition,
    state.radioIsActive,
    state.radioSeed,
    state.explicitQueueLength,
    musicService,
    dispatch,
    state.progress,
    state.duration,
  ]);

  return null;
}

export function PlayerProvider({
  children,
  skipMediaRestore = false,
}: {
  children: ReactNode;
  skipMediaRestore?: boolean;
}) {
  const [state, dispatch] = useReducer(playerReducer, initialState);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isInitializedRef = useRef(false);

  // Load persisted state on mount
  useEffect(() => {
    const config = getConfigService();
    const defaultVolume = config.get("volume");
    const shouldSkipMediaRestore = skipMediaRestore;
    void loadPlayerState().then(persistedState => {
      // Mark as initialized after attempting load (even if no saved state)
      isInitializedRef.current = true;

      if (persistedState) {
        if (persistedState.sessionHistory) {
          inkSessionHistory = persistedState.sessionHistory;
        }

        // CLI launch intents (discover/radio/play/playlist) own the session;
        // restoring the previous track would race and wipe startRadio/play.
        if (shouldSkipMediaRestore) {
          logger.info(
            "PlayerProvider",
            "Skipping media restore for CLI launch intent",
            {
              hasTrack: !!persistedState.currentTrack,
              queueLength: persistedState.queue.length,
            },
          );
          return;
        }

        logger.info("PlayerProvider", "Restoring persisted state", {
          hasTrack: !!persistedState.currentTrack,
          queueLength: persistedState.queue.length,
          progress: persistedState.progress,
          playbackMode: persistedState.playbackMode ?? "youtube",
          hasStation: !!persistedState.currentStation,
        });

        // Restore all state atomically with single dispatch
        // Volume is set separately via PlayerManager; we keep the configured default here
        dispatch({
          category: "RESTORE_STATE",
          currentTrack: persistedState.currentTrack,
          queue: persistedState.queue,
          queuePosition: persistedState.queuePosition,
          progress: persistedState.progress,
          volume: defaultVolume,
          shuffle: persistedState.shuffle,
          repeat: persistedState.repeat,
          autoplay: persistedState.autoplay ?? true,
          explicitQueueLength: persistedState.explicitQueueLength,
          playbackMode: persistedState.playbackMode ?? "youtube",
          currentStation: persistedState.currentStation ?? null,
          radioIsActive: persistedState.radioIsActive ?? false,
          radioSeed: persistedState.radioSeed ?? null,
        });
      }
    });
  }, [dispatch, skipMediaRestore]);

  // Save state on changes (debounced for progress updates)
  useEffect(() => {
    // Don't save during initial load
    if (!isInitializedRef.current) return;

    // Debounce saves (every 5 seconds for progress, immediate for other changes)
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(
      () => {
        void savePlayerState({
          currentTrack: state.currentTrack,
          queue: state.queue,
          queuePosition: state.queuePosition,
          progress: state.progress,
          volume: state.volume,
          shuffle: state.shuffle,
          repeat: state.repeat,
          autoplay: state.autoplay,
          sessionHistory: inkSessionHistory,
          explicitQueueLength: state.explicitQueueLength,
          playbackMode: state.playbackMode,
          currentStation: state.currentStation,
          radioIsActive: state.radioIsActive,
          radioSeed: state.radioSeed,
        });
      },
      // Debounce progress updates (5s), immediate for track/queue changes
      state.progress > 0 ? 5000 : 0,
    );

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [
    state.currentTrack,
    state.queue,
    state.queuePosition,
    state.progress,
    state.volume,
    state.shuffle,
    state.repeat,
    state.autoplay,
    state.explicitQueueLength,
    state.playbackMode,
    state.currentStation,
    state.radioIsActive,
    state.radioSeed,
  ]);

  // Save synchronously on exit. Every quit path calls process.exit(), which
  // skips unmount and beforeExit and would cut off an async write, and the
  // regular save above is debounced by up to 5s.
  const latestStateRef = useRef(state);
  useEffect(() => {
    latestStateRef.current = state;
  });

  useEffect(() => {
    const handleExit = () => {
      // Only save if initialized (has attempted to load or restore state)
      if (!isInitializedRef.current) return;

      const currentState = latestStateRef.current;
      savePlayerStateSync({
        currentTrack: currentState.currentTrack,
        queue: currentState.queue,
        queuePosition: currentState.queuePosition,
        progress: currentState.progress,
        volume: currentState.volume,
        shuffle: currentState.shuffle,
        repeat: currentState.repeat,
        autoplay: currentState.autoplay,
        sessionHistory: inkSessionHistory,
        explicitQueueLength: currentState.explicitQueueLength,
        playbackMode: currentState.playbackMode,
        currentStation: currentState.currentStation,
        radioIsActive: currentState.radioIsActive,
        radioSeed: currentState.radioSeed,
      });
    };

    // A SIGINT/SIGTERM listener disables Node's default exit, so exit
    // explicitly (the 'exit' listener then saves). Stop mpv first so it is
    // not orphaned; sync so Windows taskkill completes before exit.
    const handleSignal = (signal: NodeJS.Signals) => {
      getDownloadService().stopRecordingSync("exit");
      playerService.stop({ sync: true });
      process.exit(signal === "SIGINT" ? 130 : 143);
    };

    process.on("exit", handleExit);
    process.on("SIGINT", handleSignal);
    process.on("SIGTERM", handleSignal);

    return () => {
      handleExit(); // Save on component unmount
      process.off("exit", handleExit);
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
    };
  }, []);

  // Web streaming: Broadcast state changes to connected clients
  useEffect(() => {
    // Initialize web streaming service and set up command handler
    const streamingService = getWebStreamingService();

    // Set up handler for incoming commands from web clients
    const unsubscribe = streamingService.onMessage(message => {
      if (message.type === "command") {
        if (message.action.category === "PLAY_STREAM") {
          recordRadioStationPlay(message.action.station);
          getWebServerManager().refreshRadioHistory();
        }
        dispatch(message.action);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [dispatch]);

  // Stop an in-flight live/radio recording when playback leaves that stream.
  useEffect(() => {
    const nextSourceId =
      state.playbackMode === "stream"
        ? (state.currentStation?.id ?? null)
        : null;
    setCurrentStreamStation(
      state.playbackMode === "stream" ? state.currentStation : null,
    );
    void getDownloadService().stopRecordingIfSourceChanged(nextSourceId);
  }, [state.playbackMode, state.currentStation]);

  // Broadcast state changes to web clients
  useEffect(() => {
    const webServerManager = getWebServerManager();
    if (webServerManager.isServerRunning()) {
      const streamingService = getWebStreamingService();
      streamingService.onStateChange(state);
    }
  }, [state]);

  const actions = useMemo(
    () => ({
      play: (track: Track) => {
        logger.info("PlayerProvider", "play() action dispatched", {
          title: track.title,
          videoId: track.videoId,
        });
        dispatch({ category: "PLAY", track });
      },
      pause: () => dispatch({ category: "PAUSE" }),
      resume: () => dispatch({ category: "RESUME" }),
      stop: () => dispatch({ category: "STOP" }),
      next: () => dispatch({ category: "NEXT" }),
      previous: () => dispatch({ category: "PREVIOUS" }),
      seek: (position: number) => dispatch({ category: "SEEK", position }),
      setVolume: (volume: number) =>
        dispatch({ category: "SET_VOLUME", volume }),
      volumeUp: () => {
        logger.debug("PlayerActions", "volumeUp called");
        dispatch({ category: "VOLUME_UP" });
      },
      volumeDown: () => {
        logger.debug("PlayerActions", "volumeDown called");
        dispatch({ category: "VOLUME_DOWN" });
      },
      volumeFineUp: () => {
        dispatch({ category: "VOLUME_FINE_UP" });
      },
      volumeFineDown: () => {
        dispatch({ category: "VOLUME_FINE_DOWN" });
      },
      toggleShuffle: () => dispatch({ category: "TOGGLE_SHUFFLE" }),
      toggleRepeat: () => dispatch({ category: "TOGGLE_REPEAT" }),
      toggleAutoplay: () => dispatch({ category: "TOGGLE_AUTOPLAY" }),
      setQueue: (queue: Track[]) => dispatch({ category: "SET_QUEUE", queue }),
      playQueue: (queue: Track[], track: Track, position = 0) => {
        logger.info("PlayerProvider", "playQueue() action dispatched", {
          title: track.title,
          videoId: track.videoId,
          queueLength: queue.length,
          position,
        });
        dispatch({ category: "PLAY_QUEUE", queue, track, position });
      },
      addToQueue: (track: Track) =>
        dispatch({ category: "ADD_TO_QUEUE", track }),
      playNext: (track: Track) => dispatch({ category: "PLAY_NEXT", track }),
      removeFromQueue: (index: number) =>
        dispatch({ category: "REMOVE_FROM_QUEUE", index }),
      clearQueue: () => dispatch({ category: "CLEAR_QUEUE" }),
      setQueuePosition: (position: number) =>
        dispatch({ category: "SET_QUEUE_POSITION", position }),
      setSpeed: (speed: number) => dispatch({ category: "SET_SPEED", speed }),
      speedUp: () => {
        dispatch({ category: "SET_SPEED", speed: (state.speed ?? 1.0) + 0.25 });
      },
      speedDown: () => {
        dispatch({ category: "SET_SPEED", speed: (state.speed ?? 1.0) - 0.25 });
      },
      setABLoop: (a: number | null, b: number | null) => {
        dispatch({ category: "SET_AB_LOOP", a, b });
      },
      startRadio: (seed: RadioSeed) => {
        dispatch({ category: "START_RADIO", seed });
      },
      stopRadio: () => {
        dispatch({ category: "STOP_RADIO" });
      },
    }),
    [dispatch, state.speed], // dispatch is stable, but include for correctness
  );

  const contextValue = useMemo(
    () => ({
      state,
      dispatch, // Needed by PlayerManager
      ...actions,
    }),
    [state, dispatch, actions],
  );

  return (
    <PlayerContext.Provider value={contextValue}>
      <PlayerManager />
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);

  if (!context) {
    throw new Error("usePlayer must be used within PlayerProvider");
  }

  return context;
}
