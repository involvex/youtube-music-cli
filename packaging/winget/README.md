# WinGet packaging (`Involvex.YoutubeMusicCli`)

Manifests in this tree follow the [WinGet manifest schema 1.28.0](https://github.com/microsoft/winget-pkgs/tree/master/doc/manifest/schema/1.28.0) multi-file layout. They target the **standalone** Windows x64 CLI binary `youtube-music-cli-windows-x64.exe` from [GitHub Releases](https://github.com/involvex/youtube-music-cli/releases) (`InstallerType: portable`, command alias `ymc`).

Immersive Win32 (`ymc-win32.exe`) is **not** part of this package (same as Scoop bundling vs. a minimal WinGet portable).

`Involvex.YoutubeMusicCli` is listed in the [WinGet Community Repository](https://github.com/microsoft/winget-pkgs) (first version merged via [microsoft/winget-pkgs#498870](https://github.com/microsoft/winget-pkgs/pull/498870)), so end users can install it with `winget install Involvex.YoutubeMusicCli` (see [End-user install](#end-user-install) below).

## Layout

```text
packaging/winget/
  templates/                     # placeholders for scripts/generate-winget-manifest.ps1
  manifests/i/Involvex/YoutubeMusicCli/<version>/
    Involvex.YoutubeMusicCli.yaml
    Involvex.YoutubeMusicCli.installer.yaml
    Involvex.YoutubeMusicCli.locale.en-US.yaml
```

## Local validation (Windows)

```powershell
winget validate --manifest packaging/winget/manifests/i/Involvex/YoutubeMusicCli/0.3.18
```

CI runs the same check on `windows-latest` when files under `packaging/winget/` change (`.github/workflows/winget-validate.yml`).

## Regenerate manifests for a release tag

```powershell
$tag = 'v0.3.18'
$temp = New-Item -ItemType Directory -Path (Join-Path $env:TEMP 'ymc-winget') -Force
gh release download $tag --repo involvex/youtube-music-cli --pattern 'youtube-music-cli-windows-x64.exe' --dir $temp --clobber
$hash = (Get-FileHash (Join-Path $temp 'youtube-music-cli-windows-x64.exe') -Algorithm SHA256).Hash
$url = "https://github.com/involvex/youtube-music-cli/releases/download/$tag/youtube-music-cli-windows-x64.exe"
$version = $tag.TrimStart('v')
pwsh scripts/generate-winget-manifest.ps1 -Tag $tag -InstallerUrl $url -InstallerSha256 $hash `
  -OutputDir "packaging/winget/manifests/i/Involvex/YoutubeMusicCli/$version"
```

On each published release, `.github/workflows/winget-manifest.yml` performs the same steps and commits the new version folder to `main`. It does **not** open a PR against `microsoft/winget-pkgs`; submitting a new version folder there remains a manual step (see below).

### Manual workflow dispatch

GitHub loads `workflow_dispatch` from the **branch/tag you select in “Use workflow from”**, not from the release tag input. Always run from `main` (where the workflow exists), and pass the release tag as the input:

```powershell
gh workflow run "Update WinGet manifests" --ref main -f tag=v0.3.18
```

Selecting an older tag (e.g. `v0.3.18`) fails with _Workflow does not exist or does not have a workflow_dispatch trigger in this tag_ when that tag was cut before the workflow landed.

## Submit a new version to the WinGet Community Repository (manual)

The package is already listed (see above). For each new version, submit manually as described below — do not enable auto-submit in CI unless you explicitly want a PR against `microsoft/winget-pkgs` on every release.

### Prerequisites (Lukas)

1. Fork [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) under your GitHub account (classic PAT with `public_repo` if you use Komac submit later).
2. Install [Komac](https://github.com/russellbanks/Komac) or [wingetcreate](https://github.com/microsoft/winget-create) on Windows.

### Submit a new version

Copy the version folder from this repo into your `winget-pkgs` fork:

```text
manifests/i/Involvex/YoutubeMusicCli/<version>/
```

Paths must match WinGet community layout (`i/Involvex/YoutubeMusicCli`).

**Option A — Komac (recommended)**

```powershell
cd path\to\winget-pkgs
# Copy manifests from youtube-music-cli into manifests/i/Involvex/YoutubeMusicCli/<version>/
komac validate --manifest manifests/i/Involvex/YoutubeMusicCli/<version>
komac submit Involvex.YoutubeMusicCli --version <version> --skip-validation
```

Use `komac submit` only when the folder is ready; it opens the PR to `microsoft/winget-pkgs`.

**Option B — wingetcreate**

```powershell
winget validate --manifest manifests/i/Involvex/YoutubeMusicCli/<version>
wingetcreate submit manifests/i/Involvex/YoutubeMusicCli/<version>
```

### After a version is merged

For updates, either:

- Copy the new `<version>` folder from this repository after each release, then `komac submit` / `wingetcreate submit`, or
- Optionally add [vedantmgoyal9/winget-releaser](https://github.com/vedantmgoyal9/winget-releaser) to a **separate**, reviewed workflow (it always creates a winget-pkgs PR; its precondition — at least one version already merged — is now met, but enabling it is still optional).

## End-user install

`Involvex.YoutubeMusicCli` is officially available in the WinGet Community Repository — the recommended way to install on Windows:

```powershell
winget install Involvex.YoutubeMusicCli
```

Update later with:

```powershell
winget upgrade Involvex.YoutubeMusicCli
```

Requires [mpv](https://mpv.io/) (`mpv-player.mpv` in WinGet) and [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`yt-dlp.yt-dlp` in WinGet) on `PATH`; install those separately, e.g.:

```powershell
winget install mpv-player.mpv
winget install yt-dlp.yt-dlp
```
