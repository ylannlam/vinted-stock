@echo off
setlocal
wsl.exe -d Ubuntu-24.04 --cd "%~dp0." --exec bash ./activer-base.sh
if errorlevel 1 (
  echo Activation interrompue. Verifie que Docker et Supabase sont demarres dans Ubuntu-24.04.
  pause
  exit /b 1
)
pause
