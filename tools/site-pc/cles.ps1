# Enregistre les clés du site pour le PC. À lancer par l'utilisateur : aucune valeur ne s'affiche.
# Les clés de la base viennent du serveur Ubuntu de ce PC, celle de Muse du fichier chiffré de Windows ; le reste est demandé.
param([string]$Dossier=(Join-Path $env:USERPROFILE '.stock-vinted-site'),
  [string]$ReglagesBase='/home/utilisateur/supabase-stock-vinted/.env',[string]$Compte='root',
  [string]$Muse=(Join-Path $env:USERPROFILE '.cle-muse.txt'),[switch]$SansQuestion)
$ErrorActionPreference='Stop'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$base='http://127.0.0.1:8000'
$fichier=Join-Path $Dossier 'site.env'
New-Item -ItemType Directory -Force $Dossier | Out-Null
icacls $Dossier /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
$valeurs=[ordered]@{}
if(Test-Path $fichier){ foreach($l in Get-Content $fichier -Encoding utf8){ if($l -match "^([A-Za-z_]+)='(.*)'$"){ $valeurs[$matches[1]]=$matches[2] } } }
function Save-Cles { $lignes=foreach($k in $valeurs.Keys){ "$k='$($valeurs[$k])'" }; [IO.File]::WriteAllLines($fichier,[string[]]$lignes,(New-Object Text.UTF8Encoding $false)) }
# Rend le code de réponse, jamais le contenu. 0 = pas de réponse.
function Test-Adresse($url,$entetes){
  try { return [int](Invoke-WebRequest -UseBasicParsing -Uri $url -Headers $entetes -TimeoutSec 20).StatusCode }
  catch { if($_.Exception.Response){ return [int]$_.Exception.Response.StatusCode } else { return 0 } }
}
function Test-Cle($nom,$v){
  switch($nom){
    'VITE_SUPABASE_ANON_KEY'    { Test-Adresse "$base/auth/v1/settings" @{apikey=$v} }
    'SUPABASE_SERVICE_ROLE_KEY' { Test-Adresse "$base/auth/v1/admin/users?per_page=1" @{apikey=$v;Authorization="Bearer $v"} }
    'SCALENCY_API_KEY'          { Test-Adresse 'https://app.scalencyai.com/api/pub/public_api/v1/accounts?limit=1' @{Authorization="Bearer $v";Accept='application/json'} }
    'gemini_vinted'             { Test-Adresse 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1' @{'x-goog-api-key'=$v} }
    default { 200 }
  }
}
function Add-Cle($nom,$titre,$v){
  if($v -match "['\r\n]"){ Write-Host "  $titre : refusée, caractère impossible." -ForegroundColor Red; return $false }
  $code=Test-Cle $nom $v
  if($code -in 400,401,403,404){ Write-Host "  $titre : refusée par le service (réponse $code)." -ForegroundColor Red; return $false }
  $valeurs[$nom]=$v; Save-Cles
  if($code -eq 200){ Write-Host "  $titre : OK" -ForegroundColor Green } else { Write-Host "  $titre : enregistrée, mais pas vérifiée (réponse $code)." -ForegroundColor Yellow }
  return $true
}
Write-Host '1. Clés reprises sur ce PC'
$valeurs['VITE_SUPABASE_URL']='https://stock-vinted-bd46f562da6a.stock-vinted-bd46f562da6a-pc.workers.dev'
$valeurs['STOCK_VINTED_BASE']=$base
$valeurs['LISTING_DOTB_PUBLISH_ENABLED']=if($valeurs['LISTING_DOTB_PUBLISH_ENABLED']){$valeurs['LISTING_DOTB_PUBLISH_ENABLED']}else{'false'}
if(-not $valeurs['CRON_SECRET']){ $o=New-Object byte[] 32; $g=[Security.Cryptography.RandomNumberGenerator]::Create(); $g.GetBytes($o); $valeurs['CRON_SECRET']=([BitConverter]::ToString($o) -replace '-','').ToLower() }
Save-Cles
$lues=@{}
foreach($l in (& wsl.exe -d Ubuntu-24.04 -u $Compte -e grep -E '^(ANON_KEY|SERVICE_ROLE_KEY)=' $ReglagesBase)){ if($l -match '^([A-Z_]+)=(.*)$'){ $lues[$matches[1]]=$matches[2].Trim().Trim('"').Trim("'") } }
foreach($p in @(@('ANON_KEY','VITE_SUPABASE_ANON_KEY','Clé publique de la base'),@('SERVICE_ROLE_KEY','SUPABASE_SERVICE_ROLE_KEY','Clé privée de la base'))){
  if($lues[$p[0]]){ [void](Add-Cle $p[1] $p[2] $lues[$p[0]]) } else { Write-Host "  $($p[2]) : introuvable dans Ubuntu." -ForegroundColor Red }
}
if(-not $valeurs['AI_GATEWAY_API_KEY'] -and (Test-Path $Muse)){
  try { [void](Add-Cle 'AI_GATEWAY_API_KEY' 'Clé Muse' ([Net.NetworkCredential]::new('',((Get-Content $Muse -Raw).Trim() | ConvertTo-SecureString)).Password.Trim())) }
  catch { Write-Host '  Clé Muse : illisible, à remettre plus tard.' -ForegroundColor Yellow }
}
if(-not $SansQuestion){
  Write-Host ''
  Write-Host '2. Clés à coller (clic droit pour coller, puis Entrée). Entrée seule = passer.'
  foreach($d in @(@('SCALENCY_API_KEY','Clé Scalency','obligatoire'),@('gemini_vinted','Clé Gemini','textes des annonces'),
    @('STOCK_VINTED_GEMINI_TESTER_ID','STOCK_VINTED_GEMINI_TESTER_ID','visible dans Vercel avec l''oeil'),@('DOTB_API_TOKEN','Clé Dotb','seulement si tu utilises encore Dotb'))){
    while($true){
      $etat=if($valeurs[$d[0]]){'déjà enregistrée, Entrée pour garder'}else{$d[2]}
      $v=[Net.NetworkCredential]::new('',(Read-Host "$($d[1]) ($etat)" -AsSecureString)).Password.Trim()
      if(-not $v -or (Add-Cle $d[0] $d[1] $v)){ break }
      Write-Host '  Recolle-la, ou Entrée pour passer.'
    }
  }
}
Write-Host ''
$manque=@('VITE_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SCALENCY_API_KEY') | Where-Object { -not $valeurs[$_] }
if($manque){ Write-Host ('Il manque encore : '+($manque -join ', ')) -ForegroundColor Yellow } else { Write-Host 'Clés enregistrées. Tu peux revenir dans la discussion.' -ForegroundColor Green }
