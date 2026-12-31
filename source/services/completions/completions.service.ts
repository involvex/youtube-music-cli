export type ShellType = "bash" | "zsh" | "powershell" | "fish";

export const COMMANDS = [
  "play",
  "search",
  "playlist",
  "sync",
  "download",
  "record",
  "suggestions",
  "radio",
  "discover",
  "pause",
  "resume",
  "skip",
  "back",
  "plugins",
  "import",
  "completions",
  "logs",
  "config",
  "update",
  "stats",
  "recap",
  "smart-playlist",
  "queue",
  "login",
  "logout",
  "whoami",
] as const;

const SYNC_SUBCOMMANDS = ["list", "search", "push"];
const SMART_PLAYLIST_SUBCOMMANDS = ["list", "refresh"];
const QUEUE_SUBCOMMANDS = ["export", "import", "snapshot"];
const QUEUE_SNAPSHOT_ACTIONS = ["save", "list", "load"];

const PLUGINS_SUBCOMMANDS = [
  "list",
  "install",
  "remove",
  "uninstall",
  "update",
  "enable",
  "disable",
];

const IMPORT_SUBCOMMANDS = ["spotify", "youtube"];

const COMPLETIONS_SUBCOMMANDS: ShellType[] = [
  "bash",
  "zsh",
  "powershell",
  "fish",
];

const LOGS_SUBCOMMANDS = ["--open", "--get-path", "--set-path"];

const CONFIG_SUBCOMMANDS = ["doctor", "backup"];

const FLAGS = [
  "--theme",
  "--volume",
  "--shuffle",
  "--repeat",
  "--headless",
  "--win32",
  "--web",
  "--host",
  "--port",
  "--web-only",
  "--web-auth",
  "--cookies-file",
  "--cookies-from-browser",
  "--name",
  "--on-conflict",
  "--stdin",
  "--duration",
  "--output-dir",
  "--help",
  "--version",
  "--open",
  "--get-path",
  "--set-path",
  "--fix",
  "--verbose",
  "--share",
  "--export",
];

export function generateCompletion(shell: ShellType): string {
  switch (shell) {
    case "bash":
      return generateBashCompletion();
    case "zsh":
      return generateZshCompletion();
    case "powershell":
      return generatePowerShellCompletion();
    case "fish":
      return generateFishCompletion();
  }
}

function generateBashCompletion(): string {
  const cmds = COMMANDS.join(" ");
  const pluginsSubs = PLUGINS_SUBCOMMANDS.join(" ");
  const importSubs = IMPORT_SUBCOMMANDS.join(" ");
  const syncSubs = SYNC_SUBCOMMANDS.join(" ");
  const smartPlaylistSubs = SMART_PLAYLIST_SUBCOMMANDS.join(" ");
  const queueSubs = QUEUE_SUBCOMMANDS.join(" ");
  const queueSnapshotActions = QUEUE_SNAPSHOT_ACTIONS.join(" ");
  const completionsSubs = COMPLETIONS_SUBCOMMANDS.join(" ");
  const logsSubs = LOGS_SUBCOMMANDS.join(" ");
  const configSubs = CONFIG_SUBCOMMANDS.join(" ");
  const flags = FLAGS.join(" ");

  return `# youtube-music-cli bash completion
# Add to ~/.bashrc or ~/.bash_profile:
#   source <(ymc completions bash)
#   # or:
#   ymc completions bash >> ~/.bash_completion

_ymc_completions() {
    local cur prev words cword
    _init_completion || return

    local commands="${cmds}"
    local flags="${flags}"

    case "$prev" in
        plugins)
            COMPREPLY=($(compgen -W "${pluginsSubs}" -- "$cur"))
            return ;;
        import)
            COMPREPLY=($(compgen -W "${importSubs}" -- "$cur"))
            return ;;
        sync)
            COMPREPLY=($(compgen -W "${syncSubs}" -- "$cur"))
            return ;;
        smart-playlist)
            COMPREPLY=($(compgen -W "${smartPlaylistSubs}" -- "$cur"))
            return ;;
        queue)
            COMPREPLY=($(compgen -W "${queueSubs}" -- "$cur"))
            return ;;
        snapshot)
            COMPREPLY=($(compgen -W "${queueSnapshotActions}" -- "$cur"))
            return ;;
        completions)
            COMPREPLY=($(compgen -W "${completionsSubs}" -- "$cur"))
            return ;;
        logs)
            COMPREPLY=($(compgen -W "${logsSubs}" -- "$cur"))
            return ;;
        config)
            COMPREPLY=($(compgen -W "${configSubs}" -- "$cur"))
            return ;;
        login|logout|whoami)
            return ;;
        stats|recap)
            COMPREPLY=($(compgen -W "--share --export --recap --year --all --no-open" -- "$cur"))
            return ;;
        download)
            COMPREPLY=($(compgen -W "--stdin" -- "$cur"))
            return ;;
        record)
            COMPREPLY=($(compgen -W "list --duration --output-dir --name" -- "$cur"))
            return ;;
        play)
            COMPREPLY=($(compgen -W "--stdin" -- "$cur"))
            return ;;
        --cookies-file)
            COMPREPLY=($(compgen -f -- "$cur"))
            return ;;
        --cookies-from-browser)
            COMPREPLY=($(compgen -W "chrome firefox edge brave" -- "$cur"))
            return ;;
        --theme|-t)
            COMPREPLY=($(compgen -W "dark light midnight matrix" -- "$cur"))
            return ;;
        --repeat|-r)
            COMPREPLY=($(compgen -W "off all one" -- "$cur"))
            return ;;
        --set-path)
            COMPREPLY=($(compgen -f -- "$cur"))
            return ;;
    esac

    if [[ "$cur" == -* ]]; then
        COMPREPLY=($(compgen -W "$flags" -- "$cur"))
    else
        COMPREPLY=($(compgen -W "$commands" -- "$cur"))
    fi
}

complete -F _ymc_completions ymc youtube-music-cli
`;
}

function generateZshCompletion(): string {
  const commandEntries = COMMANDS.map(
    cmd => `        '${cmd}:${getCommandDescription(cmd)}'`,
  ).join("\n");

  return `#compdef ymc youtube-music-cli
# youtube-music-cli zsh completion
# Add to your zsh config:
#   source <(ymc completions zsh)
#   # or copy to a directory in $fpath:
#   ymc completions zsh > ~/.zsh/completions/_ymc

_ymc() {
    local -a commands subcommands flags

    commands=(
${commandEntries}
    )

    flags=(
        '--theme[Theme to use]:theme:(dark light midnight matrix)'
        '--volume[Initial volume (0-100)]:volume:'
        '--shuffle[Enable shuffle mode]'
        '--repeat[Repeat mode]:mode:(off all one)'
        '--headless[Run without TUI]'
        '--web[Enable web UI server]'
        '--host[Web server host (default: 0.0.0.0)]:host:'
        '--port[Web server port (default: 3000)]:port:'
        '--web-only[Run web server without CLI UI]'
        '--web-auth[Authentication token for web server]:token:'
        '--cookies-file[Cookie file path for cookie-based auth]:path:_files'
        '--cookies-from-browser[Browser to extract cookies from]:browser:(chrome firefox edge brave)'
        '--name[Custom name for imported playlist]:name:'
        '--on-conflict[Sync push conflict strategy]:strategy:(abort remote local)'
        '--help[Show help]'
        '--version[Show version]'
        '--open[Open log file in default editor]'
        '--get-path[Print log file path]'
        '--set-path[Set custom log file path]:path:_files'
        '--fix[Auto-fix config issues]'
    )

    case $words[2] in
        plugins)
            local -a plugin_cmds
            plugin_cmds=(
                'list:List installed plugins'
                'install:Install a plugin'
                'remove:Remove a plugin'
                'uninstall:Alias for remove'
                'update:Update a plugin'
                'enable:Enable a plugin'
                'disable:Disable a plugin'
            )
            _describe 'plugin commands' plugin_cmds
            return ;;
        import)
            local -a import_sources
            import_sources=('spotify:Import from Spotify' 'youtube:Import from YouTube')
            _describe 'import sources' import_sources
            return ;;
        sync)
            local -a sync_cmds
            sync_cmds=(
                'list:List locally synced playlists'
                'search:Search YouTube Music playlists to sync'
                'push:Push local membership edits back to YouTube Music'
            )
            _describe 'sync commands' sync_cmds
            return ;;
        smart-playlist)
            local -a smart_playlist_cmds
            smart_playlist_cmds=(
                'list:List smart playlist definitions'
                'refresh:Refresh one or all smart playlists'
            )
            _describe 'smart playlist commands' smart_playlist_cmds
            return ;;
        queue)
            local -a queue_cmds
            queue_cmds=(
                'export:Export the persisted queue'
                'import:Import a queue from JSON or M3U8'
                'snapshot:Save, list, or load named queue snapshots'
            )
            _describe 'queue commands' queue_cmds
            return ;;
        completions)
            local -a shells
            shells=('bash:Bash completion' 'zsh:Zsh completion' 'powershell:PowerShell completion' 'fish:Fish completion')
            _describe 'shells' shells
            return ;;
        logs)
            local -a logs_opts
            logs_opts=(
                '--open[Open log file in default editor]'
                '--get-path[Print log file path]'
                '--set-path[Set custom log file path]:path:_files'
            )
            _describe 'logs options' logs_opts
            return ;;
        config)
            local -a config_cmds
            config_cmds=(
                'doctor:Check config for issues'
                'backup:Backup or restore config and data'
            )
            _describe 'config commands' config_cmds
            return ;;
        download)
            local -a download_opts
            download_opts=('--stdin[Download targets from stdin]')
            _describe 'download options' download_opts
            return ;;
        record)
            local -a record_opts
            record_opts=(
                'list:List built-in live streams'
                '--duration[Record approx. N seconds then stop]:seconds:'
                '--output-dir[Override recordings folder]:path:_files'
                '--name[Override recording file name]:name:'
            )
            _describe 'record options' record_opts
            return ;;
        play)
            local -a play_opts
            play_opts=('--stdin[Play video IDs or URLs from stdin]')
            _describe 'play options' play_opts
            return ;;
        stats|recap)
            local -a stats_opts
            stats_opts=(
                '--share[Print + copy share card]'
                '--export[Write share card to file]:path:_files'
                '--recap[Write HTML recap and open it]'
                '--year[Open recap on a calendar year]:year:'
                '--all[Open all-time recap deck]'
                '--no-open[Write recap without opening a browser]'
            )
            _describe 'stats options' stats_opts
            return ;;
    esac

    _arguments -s \\
        $flags \\
        '1:command:->cmd' \\
        '*::args:->args'

    case $state in
        cmd)
            _describe 'commands' commands ;;
        args)
            _message 'arguments' ;;
    esac
}

_ymc
`;
}

function generatePowerShellCompletion(): string {
  const cmds = COMMANDS.map(c => `'${c}'`).join(", ");
  const pluginsSubs = PLUGINS_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const importSubs = IMPORT_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const syncSubs = SYNC_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const smartPlaylistSubs = SMART_PLAYLIST_SUBCOMMANDS.map(c => `'${c}'`).join(
    ", ",
  );
  const queueSubs = QUEUE_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const queueSnapshotActions = QUEUE_SNAPSHOT_ACTIONS.map(c => `'${c}'`).join(
    ", ",
  );
  const completionsSubs = COMPLETIONS_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const logsSubs = LOGS_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const configSubs = CONFIG_SUBCOMMANDS.map(c => `'${c}'`).join(", ");
  const flags = FLAGS.map(f => `'${f}'`).join(", ");

  return `# youtube-music-cli PowerShell completion
# Add to your PowerShell profile ($PROFILE):
#   ymc completions powershell | Out-String | Invoke-Expression

$ymcCompleterBlock = {
    param($wordToComplete, $commandAst, $cursorPosition)

    $commands = @(${cmds})
    $pluginsSubCommands = @(${pluginsSubs})
    $importSubCommands = @(${importSubs})
    $syncSubCommands = @(${syncSubs})
    $smartPlaylistSubCommands = @(${smartPlaylistSubs})
    $queueSubCommands = @(${queueSubs})
    $queueSnapshotActions = @(${queueSnapshotActions})
    $completionsSubCommands = @(${completionsSubs})
    $logsSubCommands = @(${logsSubs})
    $configSubCommands = @(${configSubs})
    $flags = @(${flags})
    $themes = @('dark', 'light', 'midnight', 'matrix')
    $repeatModes = @('off', 'all', 'one')

    $tokens = $commandAst.CommandElements
    $prevToken = if ($tokens.Count -ge 2) { $tokens[$tokens.Count - 2].ToString() } else { '' }
    $firstArg = if ($tokens.Count -ge 2) { $tokens[1].ToString() } else { '' }

    # Context-aware completions
    switch ($prevToken) {
        'plugins' {
            $pluginsSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'import' {
            $importSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'sync' {
            $syncSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'smart-playlist' {
            $smartPlaylistSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'queue' {
            $queueSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'snapshot' {
            $queueSnapshotActions | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'completions' {
            $completionsSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'logs' {
            $logsSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'config' {
            $configSubCommands | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        '--cookies-from-browser' {
            $cookieBrowsers = @('chrome', 'firefox', 'edge', 'brave')
            $cookieBrowsers | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'login' {
            $loginFlags = @('--cookies-file', '--cookies-from-browser')
            $loginFlags | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'logout' {
            return
        }
        'whoami' {
            return
        }
        'download' {
            $downloadFlags = @('--stdin')
            $downloadFlags | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'record' {
            $recordFlags = @('list', '--duration', '--output-dir', '--name')
            $recordFlags | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        'play' {
            $playFlags = @('--stdin')
            $playFlags | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        { $_ -in 'stats', 'recap' } {
            $statsFlags = @('--share', '--export', '--recap', '--year', '--all', '--no-open')
            $statsFlags | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        { $_ -in '--theme', '-t' } {
            $themes | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
        { $_ -in '--repeat', '-r' } {
            $repeatModes | Where-Object { $_ -like "$wordToComplete*" } |
                ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
            return
        }
    }

    if ($wordToComplete.StartsWith('-')) {
        $flags | Where-Object { $_ -like "$wordToComplete*" } |
            ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
    } elseif ($firstArg -eq $wordToComplete -or $tokens.Count -le 1) {
        $commands | Where-Object { $_ -like "$wordToComplete*" } |
            ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
    }
}

Register-ArgumentCompleter -Native -CommandName @('ymc', 'youtube-music-cli') -ScriptBlock $ymcCompleterBlock
`;
}

function generateFishCompletion(): string {
  const commandCompletions = COMMANDS.map(
    cmd =>
      `complete -c ymc -n '__fish_use_subcommand' -f -a '${cmd}' -d '${getCommandDescription(cmd)}'`,
  ).join("\n");

  const pluginsCompletions = PLUGINS_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from plugins' -f -a '${sub}'`,
  ).join("\n");

  const importCompletions = IMPORT_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from import' -f -a '${sub}'`,
  ).join("\n");

  const syncCompletions = SYNC_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from sync' -f -a '${sub}'`,
  ).join("\n");

  const smartPlaylistCompletions = SMART_PLAYLIST_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from smart-playlist' -f -a '${sub}'`,
  ).join("\n");

  const queueCompletions = QUEUE_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from queue' -f -a '${sub}'`,
  ).join("\n");

  const queueSnapshotCompletions = QUEUE_SNAPSHOT_ACTIONS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from snapshot' -f -a '${sub}'`,
  ).join("\n");

  const completionsCompletions = COMPLETIONS_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from completions' -f -a '${sub}'`,
  ).join("\n");

  const logsCompletions = LOGS_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from logs' -f -a '${sub}'`,
  ).join("\n");

  const configCompletions = CONFIG_SUBCOMMANDS.map(
    sub =>
      `complete -c ymc -n '__fish_seen_subcommand_from config' -f -a '${sub}'`,
  ).join("\n");

  const stdinCompletions = [
    `complete -c ymc -n '__fish_seen_subcommand_from download' -l stdin -d 'Download targets from stdin'`,
    `complete -c ymc -n '__fish_seen_subcommand_from play' -l stdin -d 'Play video IDs or URLs from stdin'`,
    `complete -c ymc -n '__fish_seen_subcommand_from record' -f -a 'list'`,
    `complete -c ymc -n '__fish_seen_subcommand_from record' -l duration -d 'Record approx. N seconds then stop' -r`,
    `complete -c ymc -n '__fish_seen_subcommand_from record' -l output-dir -d 'Override recordings folder' -r -F`,
  ].join("\n");

  return `# youtube-music-cli fish completion
# Save to: ~/.config/fish/completions/ymc.fish
#   ymc completions fish > ~/.config/fish/completions/ymc.fish

# Disable file completions by default
complete -c ymc -f

# Main commands
${commandCompletions}

# Plugins subcommands
${pluginsCompletions}

# Import subcommands
${importCompletions}

# Sync subcommands
${syncCompletions}

# Smart playlist subcommands
${smartPlaylistCompletions}

# Queue subcommands
${queueCompletions}
${queueSnapshotCompletions}

# Completions subcommands
${completionsCompletions}

# Logs subcommands
${logsCompletions}

# Stdin flags
${stdinCompletions}

# Config subcommands
${configCompletions}

# Flags
complete -c ymc -l theme -s t -d 'Theme to use' -r -a 'dark light midnight matrix'
complete -c ymc -l volume -s v -d 'Initial volume (0-100)' -r
complete -c ymc -l shuffle -s s -d 'Enable shuffle mode'
complete -c ymc -l repeat -s r -d 'Repeat mode' -r -a 'off all one'
complete -c ymc -l headless -d 'Run without TUI'
complete -c ymc -l web -d 'Enable web UI server'
complete -c ymc -l host -d 'Web server host (default: 0.0.0.0)' -r
complete -c ymc -l port -d 'Web server port (default: 3000)' -r
complete -c ymc -l web-only -d 'Run web server without CLI UI'
complete -c ymc -l web-auth -d 'Authentication token for web server' -r
complete -c ymc -l cookies-file -d 'Cookie file path for cookie-based auth' -r -F
complete -c ymc -l cookies-from-browser -d 'Browser to extract cookies from' -r -a 'chrome firefox edge brave'
complete -c ymc -l name -d 'Custom name for imported playlist' -r
complete -c ymc -l on-conflict -d 'Sync push conflict strategy' -r -a 'abort remote local'
complete -c ymc -l help -s h -d 'Show help'
complete -c ymc -l version -d 'Show version'
complete -c ymc -l open -d 'Open log file in default editor'
complete -c ymc -l get-path -d 'Print log file path'
complete -c ymc -l set-path -d 'Set custom log file path' -r -F
complete -c ymc -l fix -d 'Auto-fix config issues'
complete -c ymc -l verbose -s V -d 'Enable verbose logging output'
complete -c ymc -l share -d 'Print + copy stats share card'
complete -c ymc -l export -d 'Write stats share card to file' -r -F
complete -c ymc -l recap -d 'Write HTML listening recap and open it'
complete -c ymc -l year -d 'Open recap on a calendar year' -r
complete -c ymc -l all -d 'Open all-time recap deck'
complete -c ymc -l no-open -d 'Write recap without opening a browser'

# Also register for youtube-music-cli
complete -c youtube-music-cli -w ymc
`;
}

function getCommandDescription(cmd: string): string {
  const descriptions: Record<string, string> = {
    play: "Play a track by ID or YouTube URL",
    search: "Search for tracks",
    playlist: "Play a playlist by ID",
    sync: "Pull or push YouTube Music playlist membership",
    download: "Download a track or saved playlist",
    record: "Record a live stream via yt-dlp",
    suggestions: "Show music suggestions",
    radio: "Play a radio station by ID",
    discover: "Start a history-seeded Discovery Queue",
    pause: "Pause playback",
    resume: "Resume playback",
    skip: "Skip to next track",
    back: "Go to previous track",
    plugins: "Manage plugins",
    import: "Import playlists from Spotify or YouTube",
    completions: "Generate shell completion scripts",
    logs: "View and manage debug logs",
    config: "Manage configuration",
    update: "Check for updates and auto-update",
    stats: "Print listening statistics",
    recap: "Write and open an HTML listening recap",
    "smart-playlist": "List or refresh history-based smart playlists",
    queue: "Export, import, or snapshot the persisted queue",
    login: "Sign in to YouTube Music",
    logout: "Sign out and remove credentials",
    whoami: "Show current account status",
  };
  return descriptions[cmd] ?? cmd;
}
