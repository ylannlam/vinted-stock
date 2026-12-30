# Enregistre la clé Claude du site. À lancer par l'utilisateur : la clé ne s'affiche jamais. Les autres clés ne changent pas.
param([string]$Fichier=(Join-Path $env:USERPROFILE '.stock-vinted-site\site.env'))
$ErrorActionPreference='Stop'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
if(-not (Test-Path $Fichier)){ Write-Host 'Fichier des clés du site introuvable.' -ForegroundColor Red; exit 1 }
while($true){
  $v=[Net.NetworkCredential]::new('',(Read-Host 'Colle ta clé Claude (clic droit), puis Entrée' -AsSecureString)).Password.Trim()
  if(-not $v){ Write-Host 'Rien enregistré.' -ForegroundColor Yellow; exit 0 }
  if($v -notmatch '^sk-ant-[A-Za-z0-9_-]+$'){ Write-Host "  Ce n'est pas une clé Claude : elle commence par sk-ant-. Recolle-la." -ForegroundColor Red; continue }
  try { $code=[int](Invoke-WebRequest -UseBasicParsing -Uri 'https://api.anthropic.com/v1/models?limit=1' -Headers @{'x-api-key'=$v;'anthropic-version'='2026-10-21'} -TimeoutSec 20).StatusCode }
  catch { $code=if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0} }
  if($code -in 401,403){ Write-Host "  Clé refusée par Claude (réponse $code). Recolle-la." -ForegroundColor Red; continue }
  $lignes=@(Get-Content $Fichier -Encoding utf8 | Where-Object { $_ -notmatch '^ANTHROPIC_API_KEY=' })+"ANTHROPIC_API_KEY='$v'"
  [IO.File]::WriteAllLines($Fichier,[string[]]$lignes,(New-Object Text.UTF8Encoding $false))
  if($code -eq 200){ Write-Host 'Clé Claude : OK. Tu peux revenir dans la discussion.' -ForegroundColor Green } else { Write-Host "Clé enregistrée, mais pas vérifiée (réponse $code)." -ForegroundColor Yellow }
  exit 0
}
