$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$sourceDir = Join-Path $PSScriptRoot 'shein-collector'
$archivePath = Join-Path $repoRoot 'public/downloads/shein-collector.zip'
# An explicit allowlist prevents browser profiles, credentials and dependencies entering the archive.
$names = @('package.json', 'package-lock.json', 'collector.mjs', 'opera-session.mjs', 'queue-wake.mjs', 'variants.mjs', 'size-guide.mjs', 'launcher.cjs', 'extract.mjs', 'photos.mjs', 'enrich.mjs', 'run.bat', 'installer.cmd', 'demarrage.ps1', 'activer-base.cmd', 'activer-base.sh', 'LIRE-MOI.txt')
$names += @('gallery.mjs','diagnostics.mjs')
$files = $names | ForEach-Object { Join-Path $sourceDir $_ }
Compress-Archive -LiteralPath $files -DestinationPath $archivePath -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$package = [IO.Compression.ZipFile]::Open($archivePath,'Update')
try {
  $schema = Join-Path $repoRoot 'supabase/migrations/20261201182544_shein_library_work.sql'
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package,$schema,'shein-library.sql') | Out-Null
  $priority = Join-Path $repoRoot 'supabase/migrations/20261201235500_shein_manual_priority.sql'
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package,$priority,'shein-priority.sql') | Out-Null
} finally { $package.Dispose() }
$names += @('shein-library.sql','shein-priority.sql')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
  $entries = @($archive.Entries | ForEach-Object { $_.FullName })
  if (Compare-Object ($names | Sort-Object) ($entries | Sort-Object)) { throw 'Unexpected archive entries' }
  Write-Output "Archive verified: $($entries.Count) files, no profile or credentials."
} finally { $archive.Dispose() }

$manifest = [ordered]@{
  version = (Get-Content -Raw -LiteralPath (Join-Path $sourceDir 'package.json') | ConvertFrom-Json).version
  sha256 = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
}
$manifestPath = Join-Path $repoRoot 'public/downloads/shein-collector-version.json'
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Compress) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
