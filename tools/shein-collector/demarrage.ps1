param([switch]$Retirer)
$ErrorActionPreference = 'Stop'
$dossier = [Environment]::GetFolderPath('Startup')
$lien = Join-Path $dossier 'Robot SHEIN - Stock Vinted.lnk'
if ($Retirer) {
  if (Test-Path -LiteralPath $lien) { Remove-Item -LiteralPath $lien }
  Write-Output 'Démarrage automatique désactivé.'
  return
}
$raccourci = (New-Object -ComObject WScript.Shell).CreateShortcut($lien)
$raccourci.TargetPath = Join-Path $PSScriptRoot 'run.bat'
$raccourci.WorkingDirectory = $PSScriptRoot
$raccourci.WindowStyle = 7
$raccourci.Save()
Write-Output 'Le robot se lancera à la prochaine ouverture de cette session Windows.'
