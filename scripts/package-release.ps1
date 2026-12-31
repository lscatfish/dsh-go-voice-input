# Build an allowlisted release ZIP from a freshly built npm tarball.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$pkg = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$base = "$($pkg.name)-$($pkg.version)"
$tarball = "$base.tgz"
$zip = "$base-windows-x64.zip"
$install = Join-Path $root 'installer\Install.ps1'
if (!(Get-Content -Raw -LiteralPath $install).Contains("'$tarball'")) {
    throw 'Update the installer to match the package version.'
}

function Get-ReleaseHash([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$files = [ordered]@{
    'Install.cmd' = Join-Path $root 'installer\Install.cmd'
    'Install.ps1' = $install
    'README.md' = Join-Path $root 'README.md'
    'README.zh-CN.md' = Join-Path $root 'README.zh-CN.md'
    'LICENSE' = Join-Path $root 'LICENSE'
    'config.example.json' = Join-Path $root 'config.example.json'
    $tarball = Join-Path $dist $tarball
}
$tarHash = Get-ReleaseHash $files[$tarball]
$zipPath = Join-Path $dist $zip
$stream = [IO.File]::Open($zipPath, [IO.FileMode]::Create)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in @($files.Keys) + 'SHA256SUMS') {
            $entry = $archive.CreateEntry($name)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $out = $entry.Open()
            try {
                if ($name -eq 'SHA256SUMS') {
                    $bytes = [Text.Encoding]::ASCII.GetBytes("$tarHash  $tarball" + [char]10)
                } elseif ($name -eq 'Install.cmd') {
                    $cmd = [IO.File]::ReadAllText($files[$name]) -replace '\r?\n', ([string][char]13 + [char]10)
                    $bytes = [Text.Encoding]::ASCII.GetBytes($cmd)
                } else {
                    $bytes = [IO.File]::ReadAllBytes($files[$name])
                }
                $out.Write($bytes, 0, $bytes.Length)
            } finally { $out.Dispose() }
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
$checks = "$tarHash  $tarball" + [char]10 + "$(Get-ReleaseHash $zipPath)  $zip" + [char]10
[IO.File]::WriteAllText((Join-Path $dist 'SHA256SUMS'), $checks, [Text.Encoding]::ASCII)
Write-Host $checks
