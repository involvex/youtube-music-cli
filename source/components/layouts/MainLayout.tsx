import { Box } from "ink";
// Main layout shell
import React, { useCallback, useEffect, useMemo, useRef } from "react";

import {
  registerGoHomeCallback,
  setCurrentViewForCtrlC,
  useKeyBinding,
} from "../../hooks/useKeyboard.ts";
import { useNavigation } from "../../hooks/useNavigation.ts";
import { usePlayer } from "../../hooks/usePlayer.ts";
import { useTerminalSize } from "../../hooks/useTerminalSize.ts";
import { useTerminalTitle } from "../../hooks/useTerminalTitle.ts";
import { useTheme } from "../../hooks/useTheme.ts";
import { getConfigService } from "../../services/config/config.service.ts";
import { getDownloadQueueService } from "../../services/download/download-queue.service.ts";
import { toggleCurrentStreamRecording } from "../../services/download/recording-toggle.ts";
import { refreshOfflineState } from "../../services/offline/offline-mode.service.ts";
import {
  startWindowsMediaKeys,
  stopWindowsMediaKeys,
} from "../../services/player/media-keys.service.ts";
import { getPlayerService } from "../../services/player/player.service.ts";
import { VIEW } from "../../utils/constants.ts";
import { resolveKeybinding } from "../../utils/keybinding-resolver.ts";
import { nextSeekPosition, SEEK_STEP_SECONDS } from "../../utils/seek.ts";
import AIChatView from "../ai/AIChatView.tsx";
import LoginView from "../auth/LoginView.tsx";
import Help from "../common/Help.tsx";
import ShortcutsBar from "../common/ShortcutsBar.tsx";
import ConfigLayout from "../config/ConfigLayout.tsx";
import KeybindingsLayout from "../config/KeybindingsLayout.tsx";
import ExportLayout from "../export/ExportLayout.tsx";
import ImportLayout from "../import/ImportLayout.tsx";
import Suggestions from "../player/Suggestions.tsx";
import PlaylistList from "../playlist/PlaylistList.tsx";
import SmartPlaylistList from "../playlist/SmartPlaylistList.tsx";
import SearchHistory from "../search/SearchHistory.tsx";
import Settings from "../settings/Settings.tsx";
import StatsDashboard from "../stats/StatsDashboard.tsx";
import AccountLibraryLayout from "./AccountLibraryLayout.tsx";
import AIPlaylistLayout from "./AIPlaylistLayout.tsx";
import DownloadsLayout from "./DownloadsLayout.tsx";
import ExploreLayout from "./ExploreLayout.tsx";
import FavoritesLayout from "./FavoritesLayout.tsx";
import GenresLayout from "./GenresLayout.tsx";
import HistoryLayout from "./HistoryLayout.tsx";
import HomeLayout from "./HomeLayout.tsx";
import LiveStreamsLayout from "./LiveStreamsLayout.tsx";
import LyricsLayout from "./LyricsLayout.tsx";
import MiniPlayerLayout from "./MiniPlayerLayout.tsx";
import MoodRadioLayout from "./MoodRadioLayout.tsx";
import NewReleasesLayout from "./NewReleasesLayout.tsx";
import OfflineLayout from "./OfflineLayout.tsx";
import PlayerLayout from "./PlayerLayout.tsx";
import PluginsLayout from "./PluginsLayout.tsx";
import RadioStreamsLayout from "./RadioStreamsLayout.tsx";
import SearchLayout from "./SearchLayout.tsx";
import TrendingLayout from "./TrendingLayout.tsx";

function MainLayout() {
  const { theme } = useTheme();
  const { state: navState, dispatch } = useNavigation();
  const {
    resume,
    seek,
    state: playerState,
    next,
    previous,
    pause,
  } = usePlayer();
  const { columns } = useTerminalSize();
  useTerminalTitle();
  const mediaKeyStateRef = useRef({
    isPlaying: playerState.isPlaying,
    pause,
    resume,
    next,
    previous,
  });

  useEffect(() => {
    mediaKeyStateRef.current = {
      isPlaying: playerState.isPlaying,
      pause,
      resume,
      next,
      previous,
    };
  }, [playerState.isPlaying, pause, resume, next, previous]);

  useEffect(() => {
    startWindowsMediaKeys({
      onTogglePlay: () => {
        const current = mediaKeyStateRef.current;
        if (current.isPlaying) {
          current.pause();
        } else {
          current.resume();
        }
      },
      onNext: () => {
        mediaKeyStateRef.current.next();
      },
      onPrevious: () => {
        mediaKeyStateRef.current.previous();
      },
    });
    return () => {
      void stopWindowsMediaKeys();
    };
  }, []);

  // Resume any persisted download-queue jobs from a previous session.
  useEffect(() => {
    void getDownloadQueueService().hydrate();
  }, []);

  // Responsive padding based on terminal size
  const getPadding = () => (columns < 100 ? 0 : 1);

  // Navigate to different views
  const goToSearch = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.SEARCH });
  }, [dispatch]);

  const goToPlaylists = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.PLAYLISTS });
  }, [dispatch]);

  const goToSuggestions = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.SUGGESTIONS });
  }, [dispatch]);

  const goToPlugins = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.PLUGINS });
  }, [dispatch]);

  const goToSettings = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.SETTINGS });
  }, [dispatch]);

  const goToHistory = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.HISTORY });
  }, [dispatch]);

  const goToHome = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.HOME });
  }, [dispatch]);

  const goToHelp = useCallback(() => {
    if (navState.currentView === VIEW.HELP) {
      dispatch({ category: "GO_BACK" });
      return;
    }

    dispatch({ category: "NAVIGATE", view: VIEW.HELP });
  }, [dispatch, navState.currentView]);

  const handleQuit = useCallback(() => {
    // From player view, quit the app
    if (navState.currentView === VIEW.PLAYER) {
      process.exit(0);
    }
    // From other views, go back
    dispatch({ category: "GO_BACK" });
  }, [navState.currentView, dispatch]);

  const goToLyrics = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.LYRICS });
  }, [dispatch]);

  const goToTrending = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.TRENDING });
  }, [dispatch]);

  const goToExplore = useCallback(() => {
    // Don't navigate to explore if we're in plugins view (e key is used for enable/disable there)
    if (navState.currentView !== VIEW.PLUGINS) {
      dispatch({ category: "NAVIGATE", view: VIEW.EXPLORE });
    }
  }, [dispatch, navState.currentView]);

  const goToImport = useCallback(() => {
    // Don't navigate to import if we're in plugins view (i key is used for plugin install there)
    // Don't navigate to import if we're in settings view (user navigates settings items with Enter)
    if (
      navState.currentView !== VIEW.PLUGINS &&
      navState.currentView !== VIEW.SETTINGS
    ) {
      dispatch({ category: "NAVIGATE", view: VIEW.IMPORT });
    }
  }, [dispatch, navState.currentView]);

  const goToNewReleases = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.NEW_RELEASES });
  }, [dispatch]);

  const goToGenres = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.GENRES });
  }, [dispatch]);

  const goToStats = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.STATS });
  }, [dispatch]);

  const goToRadioStreams = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.RADIO });
  }, [dispatch]);

  const goToLiveStreams = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.LIVE_STREAMS });
  }, [dispatch]);

  const goToMoodRadio = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.MOOD_RADIO });
  }, [dispatch]);

  const goToAIPlaylist = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.AI_PLAYLIST });
  }, [dispatch]);

  const goToSmartPlaylists = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.SMART_PLAYLISTS });
  }, [dispatch]);

  const goToOffline = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.OFFLINE });
  }, [dispatch]);

  const goToDownloads = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.DOWNLOADS });
  }, [dispatch]);

  const goToAccountLibrary = useCallback(() => {
    dispatch({ category: "NAVIGATE", view: VIEW.ACCOUNT_LIBRARY });
  }, [dispatch]);

  const handleNetworkRefresh = useCallback(async () => {
    await refreshOfflineState();
  }, []);

  const handleDetach = useCallback(() => {
    // Detach mode: Exit CLI while keeping music playing
    const player = getPlayerService();
    const config = getConfigService();

    // Get the IPC path and current URL before detaching
    const { ipcPath, currentUrl } = player.detach();

    // Save the background playback state if we have an active session
    if (ipcPath && currentUrl) {
      config.setBackgroundPlaybackState({ ipcPath, currentUrl });
    }

    // Exit the app
    process.exit(0);
  }, []);

  const handleResumeBackground = useCallback(() => {
    const player = getPlayerService();
    const config = getConfigService();
    const backgroundState = config.getBackgroundPlaybackState();
    if (!backgroundState.enabled || !backgroundState.ipcPath) {
      return;
    }

    void player
      .reattach(backgroundState.ipcPath)
      .then(() => {
        resume();
        config.clearBackgroundPlaybackState();
      })
      .catch(() => {
        config.clearBackgroundPlaybackState();
      });
  }, [resume]);

  const togglePlayerMode = useCallback(() => {
    dispatch({ category: "TOGGLE_PLAYER_MODE" });
  }, [dispatch]);

  // Global keyboard bindings
  useKeyBinding(resolveKeybinding("QUIT"), handleQuit);

  // Global back fallback (lowest priority: MainLayout registers first, and
  // KeyboardManager dispatches LIFO, so a focused view's own BACK handler
  // always wins and this only fires when nothing more specific handled it).
  // Previously this only worked in the player view and swallowed Escape
  // everywhere else, making "Esc to go back" unreliable.
  const handleGlobalBack = useCallback(() => {
    if (navState.playerMode === "mini") {
      dispatch({ category: "TOGGLE_PLAYER_MODE" });
      return;
    }
    dispatch({ category: "GO_BACK" });
  }, [dispatch, navState.playerMode]);

  useKeyBinding(resolveKeybinding("BACK"), handleGlobalBack, {
    bypassBlock: true,
  });
  useKeyBinding(
    navState.currentView === VIEW.RADIO ||
      navState.currentView === VIEW.LIVE_STREAMS
      ? []
      : resolveKeybinding("SEARCH"),
    goToSearch,
  );
  useKeyBinding(resolveKeybinding("PLAYLISTS"), goToPlaylists);
  useKeyBinding(resolveKeybinding("PLUGINS"), goToPlugins);
  useKeyBinding(resolveKeybinding("SUGGESTIONS"), goToSuggestions);
  useKeyBinding(resolveKeybinding("HISTORY"), goToHistory);
  useKeyBinding(resolveKeybinding("HOME"), goToHome);
  useKeyBinding(resolveKeybinding("SETTINGS"), goToSettings);
  useKeyBinding(resolveKeybinding("HELP"), goToHelp);
  useKeyBinding(["v"], togglePlayerMode);
  useKeyBinding(["l"], goToLyrics);
  useKeyBinding(["T"], goToTrending);
  useKeyBinding(["e"], goToExplore);
  useKeyBinding(["i"], goToImport);
  useKeyBinding(resolveKeybinding("NEW_RELEASES"), goToNewReleases);
  useKeyBinding(resolveKeybinding("GENRES"), goToGenres);
  useKeyBinding(resolveKeybinding("STATS_VIEW"), goToStats);
  useKeyBinding(resolveKeybinding("RADIO_STREAMS"), goToRadioStreams);
  useKeyBinding(resolveKeybinding("LIVE_STREAMS"), goToLiveStreams);
  useKeyBinding(resolveKeybinding("MOOD_RADIO"), goToMoodRadio);
  useKeyBinding(resolveKeybinding("AI_PLAYLIST"), goToAIPlaylist);
  useKeyBinding(resolveKeybinding("SMART_PLAYLISTS"), goToSmartPlaylists);
  useKeyBinding(resolveKeybinding("OFFLINE_QUEUE"), goToOffline);
  useKeyBinding(resolveKeybinding("DOWNLOADS_VIEW"), goToDownloads);
  useKeyBinding(
    playerState.playbackMode === "stream" &&
      (navState.currentView === VIEW.PLAYER || navState.playerMode === "mini")
      ? resolveKeybinding("RECORD")
      : [],
    () => {
      void toggleCurrentStreamRecording(playerState.currentStation);
    },
  );
  useKeyBinding(resolveKeybinding("ACCOUNT_LIBRARY"), goToAccountLibrary);
  useKeyBinding(resolveKeybinding("DETACH"), handleDetach);
  useKeyBinding(resolveKeybinding("REFRESH_NETWORK"), handleNetworkRefresh);
  useKeyBinding(resolveKeybinding("SEEK_FORWARD"), () => {
    if (!playerState.currentTrack || playerState.playbackMode === "stream") {
      return;
    }
    seek(
      nextSeekPosition(
        playerState.progress,
        SEEK_STEP_SECONDS,
        playerState.duration,
      ),
    );
  });
  useKeyBinding(resolveKeybinding("SEEK_BACKWARD"), () => {
    if (!playerState.currentTrack || playerState.playbackMode === "stream") {
      return;
    }
    seek(
      nextSeekPosition(
        playerState.progress,
        -SEEK_STEP_SECONDS,
        playerState.duration,
      ),
    );
  });
  // Playlists view uses Shift+R-adjacent keys for rename UX; avoid a global
  // reattach that can hang stdin while that screen is focused.
  useKeyBinding(
    navState.currentView === VIEW.PLAYLISTS
      ? []
      : resolveKeybinding("RESUME_BACKGROUND"),
    handleResumeBackground,
  );

  // Register goHome callback for Ctrl+C handling in search view
  useEffect(() => {
    registerGoHomeCallback(goToHome);

    return () => {
      registerGoHomeCallback(() => {});
    };
  }, [goToHome]);

  // Update current view for Ctrl+C handling when navigation changes
  useEffect(() => {
    setCurrentViewForCtrlC(navState.currentView);
  }, [navState.currentView]);

  // Memoize the view component to prevent unnecessary remounts
  // Only recreate when currentView actually changes
  const currentView = useMemo(() => {
    // In mini mode, only show the mini player bar
    if (navState.playerMode === "mini") {
      return <MiniPlayerLayout key="mini-player" />;
    }

    switch (navState.currentView) {
      case "player":
        return <PlayerLayout key="player" />;

      case "home":
        return <HomeLayout key="home" />;

      case "search":
        return <SearchLayout key="search" />;

      case "search_history":
        return (
          <SearchHistory
            key="search_history"
            onSelect={query => {
              dispatch({ category: "SET_SEARCH_QUERY", query });
            }}
          />
        );

      case "playlists":
        return <PlaylistList key="playlists" />;

      case "smart_playlists":
        return <SmartPlaylistList key="smart_playlists" />;

      case "suggestions":
        return <Suggestions key="suggestions" />;

      case "history":
        return <HistoryLayout key="history" />;

      case "settings":
        return <Settings key="settings" />;

      case "favorites":
        return <FavoritesLayout key="favorites" />;

      case "account_library":
        return <AccountLibraryLayout key="account_library" />;

      case "plugins":
        return <PluginsLayout key="plugins" />;

      case "config":
        return <ConfigLayout key="config" />;

      case "lyrics":
        return <LyricsLayout key="lyrics" />;

      case "keybindings":
        return <KeybindingsLayout key="keybindings" />;

      case "trending":
        return <TrendingLayout key="trending" />;

      case "explore":
        return <ExploreLayout key="explore" />;

      case "new_releases":
        return <NewReleasesLayout key="new_releases" />;

      case "genres":
        return <GenresLayout key="genres" />;

      case "import":
        return <ImportLayout key="import" />;

      case "export_playlists":
        return <ExportLayout key="export_playlists" />;

      case "help":
        return <Help key="help" />;

      case "ai_chat":
        return <AIChatView key="ai_chat" />;

      case "ai_recommendations":
        return <AIChatView key="ai_recommendations" />;

      case "stats":
        return <StatsDashboard key="stats" />;

      case "radio":
        return <RadioStreamsLayout key="radio" />;

      case "live_streams":
        return <LiveStreamsLayout key="live_streams" />;

      case "mood_radio":
        return <MoodRadioLayout key="mood_radio" />;

      case "ai_playlist":
        return <AIPlaylistLayout key="ai_playlist" />;

      case "login":
        return <LoginView key="login" />;

      case "offline":
        return <OfflineLayout key="offline" />;

      case "downloads":
        return <DownloadsLayout key="downloads" />;

      default:
        return <PlayerLayout key="player-default" />;
    }
  }, [navState.currentView, navState.playerMode, dispatch]);

  return (
    <Box
      flexDirection="column"
      paddingX={getPadding()}
      borderStyle="single"
      borderColor={theme.colors.primary}
    >
      {currentView}

      {/* Shortcuts bar at bottom - shows context-relevant shortcuts */}
      <ShortcutsBar />
    </Box>
  );
}

export default React.memo(MainLayout);
