# Garde le site allumé : relance après un arrêt, journal dans .stock-vinted-site\site.log.
$racine=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$dossier=Join-Path $env:USERPROFILE '.stock-vinted-site'
$cles=Join-Path $dossier 'site.env'; $journal=Join-Path $dossier 'site.log'
$verrou=New-Object Threading.Mutex($false,'Local\StockVintedSite')
if(-not $verrou.WaitOne(0)){ exit 0 }
$attente=5
while($true){
  if((Test-Path $journal) -and (Get-Item $journal).Length -gt 5MB){ Move-Item -Force $journal (Join-Path $dossier 'site.old.log') }
  $debut=Get-Date
  $p=Start-Process -FilePath 'node.exe' -ArgumentList "--env-file=`"$cles`"",'--max-old-space-size=400','tools/site-pc/serveur.mjs' -WorkingDirectory $racine -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dossier 'sortie.log') -RedirectStandardError (Join-Path $dossier 'erreurs.log')
  Set-Content -Path (Join-Path $dossier 'site.pid') -Value $p.Id -Encoding ascii
  $p.WaitForExit()
  foreach($f in 'sortie.log','erreurs.log'){ Get-Content (Join-Path $dossier $f) -Tail 200 -ErrorAction SilentlyContinue | Out-File $journal -Append -Encoding utf8 }
  "$(Get-Date -Format s) arrêt du site, relance" | Out-File $journal -Append -Encoding utf8
  if(((Get-Date)-$debut).TotalMinutes -gt 5){ $attente=5 } else { $attente=[Math]::Min(300,$attente*2) }
  Start-Sleep -Seconds $attente
}
