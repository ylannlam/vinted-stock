// Le téléphone Android du robot : son installateur, et l'icône du bureau qui le lance.
// Les mises à jour du robot ne transportent que des fichiers .mjs, .cjs et .js : le script PowerShell voyage donc ici, et le robot
// le pose dans le dossier du téléphone. L'installateur ne démarre que si l'utilisateur double-clique sur l'icône.
import {execFile} from 'node:child_process'
import {access,mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {phoneFolder} from './phone.mjs'

export const phoneScript=String.raw`# Telephone Android du robot (recherche par photo dans les applis Temu et SHEIN).
# Premier lancement : installe l'emulateur officiel de Google dans %USERPROFILE%\android-emulateur, puis ouvre le telephone pour
# installer Temu et SHEIN et s'y connecter. Lancements suivants : ouvre seulement le telephone, pour se reconnecter par exemple.
# Pendant ce temps le robot n'y touche pas (fichier occupe). Aucun mot de passe n'est lu ni enregistre par ce script.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$root=Join-Path $env:USERPROFILE 'android-emulateur'
$sdk=Join-Path $root 'sdk'; $avd=Join-Path $root 'avd'; $zips=Join-Path $root 'telechargements'; $settings=Join-Path $root 'reglages'
$emulator=Join-Path $sdk 'emulator\emulator.exe'; $adb=Join-Path $sdk 'platform-tools\adb.exe'; $ini=Join-Path $avd 'robot-temu.ini'; $busy=Join-Path $root 'occupe'
$google='https://dl.google.com/android/repository/'
$files=@(
  @{url=$google+'platform-tools_r37.0.4-win.zip';sha1='1f41bf0a29e264e62226a9800c7e5b7c0f2b39e8';to=$sdk;test=$adb},
  @{url=$google+'emulator-windows_x64-16970787.zip';sha1='7599293267e61ce67423f87848ff8219da09258b';to=$sdk;test=$emulator},
  @{url=$google+'sys-img/google_apis_playstore/x86_64-35_r09.zip';sha1='2f0054868e6aab3c098acd3decba17a82aed4176';to=(Join-Path $sdk 'system-images\android-35\google_apis_playstore');test=(Join-Path $sdk 'system-images\android-35\google_apis_playstore\x86_64\system.img')}
)
# La fenetre du telephone s'ouvre parfois trop haut ou plus grande que l'ecran, sans barre de titre : elle est ramenee dedans.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Robot -Name Fenetre -MemberDefinition @"
[StructLayout(LayoutKind.Sequential)] public struct Cadre{public int Left,Top,Right,Bottom;}
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Cadre c);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr z,int x,int y,int w,int t,uint f);
"@
function Show-Phone{
  $q=Get-Process 'qemu-system*' -ErrorAction SilentlyContinue|Where-Object{$_.Path -like ($sdk+'*') -and $_.MainWindowHandle -ne 0}|Select-Object -First 1
  if(-not $q -or [Robot.Fenetre]::IsIconic($q.MainWindowHandle)){return}
  $c=New-Object Robot.Fenetre+Cadre
  if(-not [Robot.Fenetre]::GetWindowRect($q.MainWindowHandle,[ref]$c)){return}
  $w=$c.Right-$c.Left; $t=$c.Bottom-$c.Top
  if($w -lt 50 -or $t -lt 50){return}
  $e=[System.Windows.Forms.Screen]::FromHandle($q.MainWindowHandle).WorkingArea
  if($c.Top -ge $e.Top -and $c.Bottom -le $e.Bottom -and $c.Left -ge $e.Left -and $c.Right -le $e.Right){return}
  $k=[math]::Min(1.0,($e.Height-20)/$t); $w=[int]($w*$k); $t=[int]($t*$k)
  $x=[math]::Max($e.Left+10,[math]::Min($c.Left,$e.Right-$w-10)); $y=[math]::Max($e.Top+10,[math]::Min($c.Top,$e.Bottom-$t-10))
  [Robot.Fenetre]::SetWindowPos($q.MainWindowHandle,[IntPtr]::Zero,$x,$y,$w,$t,0x14)|Out-Null
}
function Stop-Here($text){Write-Host '';Write-Host $text -ForegroundColor Yellow;exit 1}

try{
  if(-not (Test-Path $ini)){
    Write-Host 'Installation du telephone Android du robot.' -ForegroundColor Cyan
    $free=[math]::Round((Get-PSDrive ($root.Substring(0,1))).Free/1GB)
    $ram=[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB)
    Write-Host ('Ce PC : '+$ram+' Go de memoire, '+$free+' Go libres.')
    if($free -lt 18){Stop-Here 'Pas assez de place : il faut 18 Go libres. Rien n''a ete installe.'}
    if($ram -lt 7){Stop-Here 'Ce PC n''a pas assez de memoire (8 Go au moins). Rien n''a ete installe.'}
    Write-Host 'Telechargement : 2,2 Go, depuis le site officiel de Google (dl.google.com).'
    Write-Host 'Licence du SDK Android : https://developer.android.com/studio/terms'
    if((Read-Host 'Ecris OUI pour accepter cette licence et installer') -ne 'OUI'){Stop-Here 'Rien n''a ete installe.'}
    foreach($d in $zips,$settings,$avd,(Join-Path $sdk 'platforms'),(Join-Path $sdk 'licenses')){New-Item -ItemType Directory -Force $d|Out-Null}
    foreach($f in $files){
      if(Test-Path $f.test){continue}
      $name=$f.url.Split('/')[-1]; $zip=Join-Path $zips $name
      if(-not ((Test-Path $zip) -and (Get-FileHash $zip -Algorithm SHA1).Hash -eq $f.sha1)){
        Write-Host ('Telechargement de '+$name+'...')
        & (Join-Path $env:SystemRoot 'System32\curl.exe') -L --fail --retry 5 -C - -o $zip $f.url
        if((Get-FileHash $zip -Algorithm SHA1).Hash -ne $f.sha1){Remove-Item $zip;Stop-Here 'Le telechargement est abime. Relance ce fichier : il reprendra.'}
      }
      Write-Host ('Installation de '+$name+'...')
      New-Item -ItemType Directory -Force $f.to|Out-Null
      & (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $f.to
      if($LASTEXITCODE -ne 0 -or -not (Test-Path $f.test)){Remove-Item $f.test -ErrorAction SilentlyContinue;Stop-Here 'L''installation d''un fichier a echoue. Relance ce fichier.'}
      Remove-Item $zip
    }
    Set-Content -Encoding ascii (Join-Path $sdk 'licenses\android-sdk-license') @('','9002c006f4b8d9a16e715a9fa4df30ddb8abf9d9')
    $phone=Join-Path $avd 'robot-temu.avd'; New-Item -ItemType Directory -Force $phone|Out-Null
    $cores=[math]::Max(2,[math]::Min(4,[math]::Floor([Environment]::ProcessorCount/2)))
    Set-Content -Encoding ascii (Join-Path $phone 'config.ini') @"
AvdId=robot-temu
avd.ini.displayname=robot-temu
avd.ini.encoding=UTF-8
PlayStore.enabled=true
abi.type=x86_64
hw.cpu.arch=x86_64
hw.cpu.ncore=$cores
hw.ramSize=3072
vm.heapSize=256
disk.dataPartition.size=12G
hw.lcd.width=1080
hw.lcd.height=2280
hw.lcd.density=420
hw.initialOrientation=portrait
hw.gpu.enabled=yes
hw.gpu.mode=auto
hw.keyboard=yes
hw.mainKeys=no
hw.camera.back=none
hw.camera.front=none
hw.audioInput=no
hw.sdCard=no
fastboot.forceColdBoot=no
showDeviceFrame=no
image.sysdir.1=system-images\android-35\google_apis_playstore\x86_64\
tag.id=google_apis_playstore
tag.display=Google Play
target=android-35
"@
    # En dernier : le robot ne voit le telephone que si tout le reste est en place.
    New-Item -ItemType File -Force $busy|Out-Null
    Set-Content -Encoding ascii $ini @('avd.ini.encoding=UTF-8',('path='+$phone),'path.rel=avd\robot-temu.avd','target=android-35')
  }
  New-Item -ItemType File -Force $busy|Out-Null
  $env:ANDROID_SDK_ROOT=$sdk;$env:ANDROID_HOME=$sdk;$env:ANDROID_AVD_HOME=$avd;$env:ANDROID_USER_HOME=$settings;$env:ANDROID_EMULATOR_HOME=$settings
  $check=(& $emulator -accel-check 2>&1|Out-String)
  if($check -notmatch 'installed and usable'){
    Write-Host 'Windows doit activer sa fonction officielle ''Plateforme de l''hyperviseur Windows'', puis redemarrer.'
    if((Read-Host 'Ecris OUI pour l''activer') -ne 'OUI'){Stop-Here 'Le telephone ne peut pas demarrer sans elle.'}
    Start-Process dism.exe -Verb RunAs -Wait -ArgumentList '/online','/enable-feature','/featurename:HypervisorPlatform','/all','/norestart'
    Stop-Here 'Redemarre ce PC, puis relance telephone.cmd. Si ce message revient, la virtualisation est eteinte dans le BIOS du PC.'
  }
  # Le copier-coller du telephone ne doit pas se melanger a celui de Windows.
  $key='HKCU:\Software\Android Open Source Project\Emulator\set'; if(-not (Test-Path $key)){New-Item -Force $key|Out-Null}; Set-ItemProperty $key clipboardSharing 'false'
  # Le telephone du robot tourne peut-etre deja, cache : il est eteint proprement avant d'ouvrir celui-ci.
  $old=$ErrorActionPreference; $ErrorActionPreference='SilentlyContinue'
  & $adb -s emulator-5580 emu kill 2>&1|Out-Null
  for($i=0;$i -lt 40 -and (Get-Process 'qemu-system*' -ErrorAction SilentlyContinue|Where-Object{$_.Path -like ($sdk+'*')});$i++){Start-Sleep 1}
  $ErrorActionPreference=$old
  Write-Host ''
  Write-Host 'Le telephone s''ouvre (une a deux minutes la premiere fois). Dans sa fenetre :' -ForegroundColor Cyan
  Write-Host 'L''ecran reste noir pendant ce temps : c''est normal.'
  Write-Host 'Si "Allow USB debugging" s''affiche : coche "Always allow", puis clique sur "Allow". Sans cela, le robot ne peut pas s''en servir.'
  Write-Host '  1. Ouvre Play Store, connecte-toi, installe Temu et SHEIN.'
  Write-Host '  2. Ouvre Temu, connecte-toi. Ouvre SHEIN, connecte-toi (pays : France).'
  Write-Host '  3. Eteins le telephone en fermant sa fenetre. Le robot prend la suite tout seul.'
  $ErrorActionPreference='Continue'
  $run=Start-Process $emulator -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $settings 'sortie.txt') -RedirectStandardError (Join-Path $settings 'erreurs.txt') -ArgumentList '-avd robot-temu -no-audio -no-boot-anim -no-metrics -gpu host -port 5580 -no-snapshot -crash-report-mode disabled'
  # Trois minutes seulement : ensuite, la fenetre reste ou l'utilisateur la met.
  for($i=0;-not $run.HasExited;$i++){if($i -lt 90){try{Show-Phone}catch{}};Start-Sleep 2}
  Write-Host 'C''est fait : le robot utilisera ce telephone a son prochain passage.' -ForegroundColor Green
}
finally{Remove-Item $busy -ErrorAction SilentlyContinue}
`
export const phoneIcon='Téléphone du robot.lnk'
const command='@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0telephone.ps1"\r\npause\r\n'
// Les accents passent par des numéros : PowerShell lirait mal ce texte sinon.
const shortcut="$l=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) ('T'+[char]233+'l'+[char]233+'phone du robot.lnk')));$l.TargetPath=(Join-Path $env:STOCK_TELEPHONE 'telephone.cmd');$l.WorkingDirectory=$env:STOCK_TELEPHONE;$l.Save()"
const makeIcon=folder=>new Promise((resolve,reject)=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',shortcut],{windowsHide:true,timeout:30000,env:{...process.env,STOCK_TELEPHONE:folder}},e=>e?reject(e):resolve()))

// À chaque démarrage du robot : le script est remis à jour. L'icône n'est posée qu'une fois ; effacée, elle ne revient pas.
export async function preparePhone({folder=phoneFolder,dataDir,log=console.log,icon=makeIcon}){
  await mkdir(folder,{recursive:true})
  await writeFile(path.join(folder,'telephone.ps1'),phoneScript.replace(/\r?\n/g,'\r\n'))
  await writeFile(path.join(folder,'telephone.cmd'),command)
  const mark=path.join(dataDir,'telephone-icone')
  if(await access(mark).then(()=>true,()=>false))return
  await icon(folder)
  await writeFile(mark,'1')
  log('Icône « Téléphone du robot » posée sur le bureau : double-clique dessus pour installer la recherche par photo.')
}
