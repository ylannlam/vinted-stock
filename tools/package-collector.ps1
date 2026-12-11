$ErrorActionPreference = 'Stop'
# Un seul constructeur du paquet du robot : scripts/package-shein-collector.mjs (liste des fichiers, migrations SQL,
# manifeste). Ce script ne fait que l'appeler, pour que les deux chemins produisent exactement le même zip.
$repoRoot = Split-Path $PSScriptRoot -Parent
Push-Location $repoRoot
try {
  node scripts/package-shein-collector.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Construction du paquet du robot impossible.' }
} finally { Pop-Location }
