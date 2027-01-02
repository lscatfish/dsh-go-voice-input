# Installs into the current user's local Windows DSH Go web profile.
[CmdletBinding()]
param(
    [string]$DshGoDir = $env:DSH_GO_DIR,
    [switch]$WithBridge
)
$ErrorActionPreference = 'Stop'
$archive = 'dsh-go-voice-input-0.2.4.tgz'
$release = $archive -replace '^dsh-go-voice-input-|\.(tgz)$', ''
$bridge = 'dsh-go-bridge-0.5.0.tgz'
$revision = '6887ed0eb319a85e6316b33834aa3fe3e88939b0'
$homeDir = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$profileFile = Join-Path $homeDir 'profiles\web\package.json'
$bundleDir = Join-Path $homeDir 'profiles\web\node_modules\dsh-go-voice-input'
$store = Join-Path $env:LOCALAPPDATA 'dsh-go-voice-input\packages'

if (-not $DshGoDir) {
    $locations = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                   'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
                   'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')
    $DshGoDir = Get-ChildItem -LiteralPath $locations -ErrorAction SilentlyContinue |
        ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue } |
        Where-Object { $_.DisplayName -like 'DSH Go*' -and $_.InstallLocation } |
        Select-Object -First 1 -ExpandProperty InstallLocation
}
if (-not $DshGoDir) { throw 'Set DSH_GO_DIR to the folder containing dsh_go.exe.' }
$node = Join-Path $DshGoDir 'data\node\node.exe'
$cli = Join-Path $DshGoDir 'data\node\node_modules\@deepseek-ai\dsh\lib\bin.js'
if (!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath $cli -PathType Leaf)) {
    throw 'The selected DSH Go installation has no bundled DSH runtime.'
}

function Read-VoiceBundles {
    if (!(Test-Path -LiteralPath $profileFile)) { return }
    (Get-Content -LiteralPath $profileFile -Raw -Encoding UTF8 | ConvertFrom-Json).dsh.profile.bundles
}

function Read-VoiceVersion {
    $manifest = Join-Path $bundleDir 'package.json'
    if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) { return }
    $package = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($package.name -ne 'dsh-go-voice-input') { throw 'Unexpected package in the voice plugin directory.' }
    return $package.version
}

function Get-VoiceHash([string]$Path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($Path)
        try {
            return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
        } finally { $stream.Dispose() }
    } finally { $sha.Dispose() }
}

function Test-VoiceFile([string]$FileName) {
    $source = Join-Path $PSScriptRoot $FileName
    $digest = Get-VoiceHash $source
    $checks = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'SHA256SUMS')
    if ($checks -notcontains "$digest  $FileName") { throw "Checksum mismatch for $FileName" }
    return $digest
}

function Save-VoiceArchive([string]$FileName) {
    $source = Join-Path $PSScriptRoot $FileName
    $digest = Test-VoiceFile $FileName
    $target = Join-Path $store $FileName
    if (!(Test-Path -LiteralPath $target)) { [IO.File]::Copy($source, $target, $false) }
    if ((Get-VoiceHash $target) -ne $digest) {
        throw "A different copy of $FileName is already in the local package store."
    }
    return $target
}

function Get-OfficialVoiceBridge {
    $git = Get-Command git.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
    $npm = Get-Command npm.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
    $checkout = Join-Path $store ('upstream-' + [guid]::NewGuid().ToString('N'))
    & $git -c core.longpaths=true clone --filter=blob:none --no-checkout --depth 1 --branch v2.3.0 'https://github.com/ccch1mneyyy/dsh-Go.git' $checkout | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Bridge source download failed.' }
    $commit = & $git -C $checkout rev-parse HEAD
    if ($commit -ne $revision) { throw 'Unexpected bridge revision. Installation stopped.' }
    & $git -C $checkout sparse-checkout set --no-cone '/runtime/bridge/dsh-go-bridge/' | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Could not select the bridge source.' }
    & $git -C $checkout checkout --detach $revision | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Could not check out the bridge source.' }
    $bridgeDir = Join-Path $checkout 'runtime\bridge\dsh-go-bridge'
    Push-Location -LiteralPath $bridgeDir
    try {
        & $npm pack --ignore-scripts --silent | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'Could not pack the official bridge.' }
    } finally { Pop-Location }
    return (Resolve-Path -LiteralPath (Join-Path $bridgeDir $bridge)).Path
}

$platform = & $node -p "process.platform + '-' + process.arch"
if ($LASTEXITCODE -ne 0 -or $platform -ne 'win32-x64') { throw 'This release requires Windows x64 Node.js.' }
$version = & $node $cli --version
if ($LASTEXITCODE -ne 0 -or $version -notin @('0.4.0-rc.2', '0.4.1-alpha.1')) {
    throw "Unsupported DSH Host version: $version"
}
Write-Host "Target: local DSH Go web profile ($version)"
$config = if ($env:DSH_ASR_CONFIG) { $env:DSH_ASR_CONFIG } else { Join-Path $env:LOCALAPPDATA 'dsh-custom-asr\config.json' }
$local = Join-Path $PSScriptRoot 'config.local.json'
$useLocal = !$env:DSH_ASR_CONFIG -and (Test-Path -LiteralPath $local -PathType Leaf) -and !(Test-Path -LiteralPath $config)
if ($useLocal) {
    $configHash = Test-VoiceFile 'config.local.json'
    Write-Host 'This kit includes local ASR settings. They will be used for the new configuration.'
}
$installed = @(Read-VoiceBundles)
$add = @()
$plugin = $null
[void][IO.Directory]::CreateDirectory($store)
$installedVersion = Read-VoiceVersion
if ($installedVersion -and $installedVersion -notin @('0.1.0', '0.2.0', '0.2.1', '0.2.2', '0.2.3', $release)) {
    throw "Found version $installedVersion. This installer supports upgrades from v0.1.0, v0.2.0, v0.2.1, v0.2.2 or v0.2.3."
}
if ($installed -notcontains 'dsh-go-voice-input' -or $installedVersion -ne $release) {
    $plugin = Save-VoiceArchive $archive
}
if ($installed -notcontains 'dsh-go-bridge') {
    Write-Host 'DSH Go needs its upstream bridge for composer actions. It also supplies other host integrations.'
    $bundledBridge = Test-Path -LiteralPath (Join-Path $PSScriptRoot $bridge) -PathType Leaf
    if (!$bundledBridge) { Write-Host 'The bridge will be built from the pinned upstream v2.3.0 source using Git and npm.' }
    if (!$WithBridge -and (Read-Host 'Install the DSH Go bridge as well? [y/N]') -notin @('y', 'yes')) {
        throw 'Installation cancelled. No profile changes were made.'
    }
    if ($bundledBridge) { $add += Save-VoiceArchive $bridge }
    else { $add += Get-OfficialVoiceBridge }
}
if ($plugin) { $add += $plugin }
if (!(Test-Path -LiteralPath $profileFile)) {
    & $node $cli --profile web --dump-config | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the web profile.' }
}
if ($add.Count -gt 0) {
    & $node $cli plugin --profile web add @add
    if ($LASTEXITCODE -ne 0) { throw 'DSH plugin installation failed.' }
}
$after = @(Read-VoiceBundles)
if ($after -notcontains 'dsh-go-voice-input' -or $after -notcontains 'dsh-go-bridge') {
    throw 'Check the DSH web profile. A required bundle is missing.'
}
if ((Read-VoiceVersion) -ne $release -or !(Test-Path -LiteralPath (Join-Path $bundleDir 'bin\recorder.node') -PathType Leaf)) {
    throw 'The Windows recorder or expected plugin version is missing.'
}

if ($useLocal -and !(Test-Path -LiteralPath $config)) {
    if ((Test-VoiceFile 'config.local.json') -ne $configHash) { throw 'Local ASR settings changed during installation.' }
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $config))
    [IO.File]::Copy($local, $config, $false)
}
if (!(Test-Path -LiteralPath $config)) {
    Write-Host 'Configure your ASR before first use. See config.example.json and README.md.'
    Write-Host "Settings: $config"
}
Write-Host "Installed v$release. Restart the local DSH web engine in DSH Go, then open a local chat."
Write-Host 'Click Voice to record. Click Voice again to transcribe into the draft.'
