import type {
  AddToQueueAction,
  ClearQueueAction,
  NextAction,
  PauseAction,
  PlayAction,
  PlayNextAction,
  PlayStreamAction,
  PreviousAction,
  RemoveFromQueueAction,
  RestoreStateAction,
  ResumeAction,
  SeekAction,
  SetDurationAction,
  SetErrorAction,
  SetLoadingAction,
  SetQueueAction,
  SetQueuePositionAction,
  SetSpeedAction,
  SetVolumeAction,
  StartRadioAction,
  StopAction,
  StopRadioAction,
  TickAction,
  ToggleAutoplayAction,
  TogglePlayPauseAction,
  ToggleRepeatAction,
  ToggleShuffleAction,
  UpdateProgressAction,
  VolumeDownAction,
  VolumeFineDownAction,
  VolumeFineUpAction,
  VolumeUpAction,
} from "./actions.ts";
import type {
  PlaybackMode,
  RadioStation,
  StreamNowPlaying,
} from "./radio-station.types.ts";
// Player store type definitions
import type { RadioSeed } from "./radio.types.ts";
import type { Track } from "./youtube-music.types.ts";

export interface PlayerState {
  currentTrack: Track | null;
  isPlaying: boolean;
  volume: number;
  speed: number;
  progress: number;
  duration: number;
  queue: Track[];
  queuePosition: number;
  /** Shuffled play order (queue indices); null when shuffle is off. */
  playbackOrder: number[] | null;
  repeat: "off" | "all" | "one";
  shuffle: boolean;
  autoplay: boolean;
  isLoading: boolean;
  error: string | null;
  playRequestId: number;
  abLoop: { a: number | null; b: number | null };
  subtitle: string | null;
  radioIsActive: boolean;
  radioSeed: RadioSeed | null;
  explicitQueueLength: number;
  playbackMode: PlaybackMode;
  currentStation: RadioStation | null;
  streamNowPlaying: StreamNowPlaying | null;
  /** Whether the current track is served from a local download or YouTube. */
  mediaSource: "local" | "youtube" | null;
  /**
   * One-shot `loadfile` offset for the restored YouTube track.
   * Cleared when playback moves to a different start.
   */
  resumeOffsetSeconds?: number;
}

export type PlayerAction =
  | PlayAction
  | PauseAction
  | ResumeAction
  | TogglePlayPauseAction
  | StopAction
  | NextAction
  | PreviousAction
  | SeekAction
  | SetVolumeAction
  | VolumeUpAction
  | VolumeDownAction
  | VolumeFineUpAction
  | VolumeFineDownAction
  | ToggleShuffleAction
  | ToggleRepeatAction
  | ToggleAutoplayAction
  | SetQueueAction
  | import("./actions.ts").PlayQueueAction
  | AddToQueueAction
  | PlayNextAction
  | RemoveFromQueueAction
  | ClearQueueAction
  | SetQueuePositionAction
  | UpdateProgressAction
  | SetDurationAction
  | TickAction
  | SetLoadingAction
  | SetErrorAction
  | import("./actions.ts").SetMediaSourceAction
  | RestoreStateAction
  | SetSpeedAction
  | SetSpeedAction
  | import("./actions.ts").SetABLoopAction
  | import("./actions.ts").SetSubtitleAction
  | import("./actions.ts").SetStreamNowPlayingAction
  | StartRadioAction
  | StopRadioAction
  | import("./actions.ts").ToggleRadioAction
  | PlayStreamAction;
