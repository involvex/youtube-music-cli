# scripts/generate-winget-manifest.ps1
param(
    [Parameter(Mandatory = $true)][string]$Tag,
    [Parameter(Mandatory = $true)][string]$InstallerUrl,
    [Parameter(Mandatory = $true)][string]$InstallerSha256,
    [Parameter(Mandatory = $true)][string]$OutputDir
)

$version = $Tag.TrimStart('v')
$releaseNotesUrl = "https://github.com/involvex/youtube-music-cli/releases/tag/$Tag"
$templateDir = Join-Path $PSScriptRoot '..\packaging\winget\templates'
$shaUpper = $InstallerSha256.ToUpperInvariant()

if (-not (Test-Path $templateDir)) {
    Write-Error "Template directory not found: $templateDir"
    exit 1
}

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

$replacements = @{
    '{{VERSION}}'            = $version
    '{{INSTALLER_URL}}'      = $InstallerUrl
    '{{INSTALLER_SHA256}}'   = $shaUpper
    '{{RELEASE_NOTES_URL}}'  = $releaseNotesUrl
}

Get-ChildItem -Path $templateDir -Filter '*.yaml' | ForEach-Object {
    $content = Get-Content -Raw $_.FullName
    foreach ($key in $replacements.Keys) {
        $content = $content.Replace($key, $replacements[$key])
    }
    $dest = Join-Path $OutputDir $_.Name
    $content | Set-Content -Path $dest -Encoding utf8NoBOM
    Write-Host "Wrote $dest"
}