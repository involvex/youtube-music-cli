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

# bun fmt (bracketSpacing) rewrites {{TOKEN}} to { { TOKEN } }; replace both.
$tokenValues = @{
    'VERSION'           = $version
    'INSTALLER_URL'     = $InstallerUrl
    'INSTALLER_SHA256'  = $shaUpper
    'RELEASE_NOTES_URL' = $releaseNotesUrl
}

$replacements = [ordered]@{}
foreach ($name in $tokenValues.Keys) {
    $value = $tokenValues[$name]
    $replacements["{{$name}}"] = $value
    $replacements["{ { $name } }"] = $value
}

$leftoverPattern = '\{\s*\{\s*[A-Z0-9_]+\s*\}\s*\}'

Get-ChildItem -Path $templateDir -Filter '*.yaml' | ForEach-Object {
    $content = Get-Content -Raw $_.FullName
    foreach ($key in $replacements.Keys) {
        $content = $content.Replace($key, $replacements[$key])
    }
    if ($content -match $leftoverPattern) {
        Write-Error "Unreplaced placeholder in $($_.Name): $($Matches[0])"
        exit 1
    }
    $dest = Join-Path $OutputDir $_.Name
    $content | Set-Content -Path $dest -Encoding utf8NoBOM
    Write-Host "Wrote $dest"
}
