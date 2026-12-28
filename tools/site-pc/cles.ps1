# Enregistre les clés du site pour le PC. À lancer par l'utilisateur : les valeurs tapées ne s'affichent pas.
$ErrorActionPreference='Stop'
$dossier=Join-Path $env:USERPROFILE '.stock-vinted-site'
$fichier=Join-Path $dossier 'site.env'
New-Item -ItemType Directory -Force $dossier | Out-Null
icacls $dossier /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
$valeurs=[ordered]@{}
if(Test-Path $fichier){ foreach($l in Get-Content $fichier -Encoding utf8){ if($l -match "^([A-Za-z_]+)='(.*)'$"){ $valeurs[$matches[1]]=$matches[2] } } }
$demandes=@(
  @('VITE_SUPABASE_URL','Adresse publique de la base (https://...workers.dev)',$true),
  @('VITE_SUPABASE_ANON_KEY','Clé publique de la base (ANON_KEY)',$true),
  @('SUPABASE_SERVICE_ROLE_KEY','Clé privée de la base (SERVICE_ROLE_KEY)',$true),
  @('SCALENCY_API_KEY','Clé Scalency',$true),
  @('gemini_vinted','Clé Gemini',$false),
  @('AI_GATEWAY_API_KEY','Clé Muse (Vercel AI Gateway)',$false),
  @('DOTB_API_TOKEN','Clé Dotb',$false),
  @('STOCK_VINTED_GEMINI_TESTER_ID','Identifiant testeur Gemini',$false))
Write-Host 'Colle chaque clé puis Entrée. Entrée seule = garder la valeur déjà enregistrée, ou passer une clé facultative.'
foreach($d in $demandes){
  $etat=if($valeurs[$d[0]]){'déjà enregistrée'}elseif($d[2]){'obligatoire'}else{'facultative'}
  $s=Read-Host "$($d[1]) [$($d[0])] ($etat)" -AsSecureString
  $v=[Net.NetworkCredential]::new('',$s).Password.Trim()
  if($v.Contains("'")){ Write-Host '  Refusée : cette clé contient un caractère impossible.'; continue }
  if($v){ $valeurs[$d[0]]=$v }
}
$valeurs['STOCK_VINTED_BASE']='http://127.0.0.1:8000'
if(-not $valeurs['CRON_SECRET']){ $o=New-Object byte[] 32; $g=[Security.Cryptography.RandomNumberGenerator]::Create(); $g.GetBytes($o); $valeurs['CRON_SECRET']=([BitConverter]::ToString($o) -replace '-','').ToLower() }
$lignes=foreach($k in $valeurs.Keys){ "$k='$($valeurs[$k])'" }
[IO.File]::WriteAllLines($fichier,[string[]]$lignes,(New-Object Text.UTF8Encoding $false))
$manque=$demandes | Where-Object { $_[2] -and -not $valeurs[$_[0]] } | ForEach-Object { $_[0] }
if($manque){ Write-Host ('Il manque encore : '+($manque -join ', ')) } else { Write-Host 'Clés enregistrées. Tu peux revenir dans la discussion.' }
