@echo off
setlocal
cd /d "%~dp0"
echo Activation de la bibliotheque dans le Supabase local de Stock Vinted...
wsl.exe -d Ubuntu-24.04 --cd "%~dp0." --exec bash ./activer-base.sh
if errorlevel 1 (
  echo Verifie que le serveur Docker Stock Vinted est demarre, puis relance installer.cmd.
  pause
  exit /b 1
)
set "STOCK_ROBOT_DIR=%~dp0"
powershell.exe -NoProfile -Command "$d=[Environment]::GetFolderPath('Startup'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Robot SHEIN - Stock Vinted.lnk')); $s.TargetPath=(Join-Path $env:STOCK_ROBOT_DIR 'run.bat'); $s.WorkingDirectory=$env:STOCK_ROBOT_DIR; $s.WindowStyle=7; $s.Save()"
if errorlevel 1 echo Windows n'a pas active le demarrage automatique. run.bat reste disponible.
call "%~dp0run.bat"
