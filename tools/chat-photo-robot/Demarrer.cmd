@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 goto :node
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"
if errorlevel 1 goto :node
node -e "process.exit(require('playwright-core/package.json').version === require('./package.json').dependencies['playwright-core'] ? 0 : 1)" >nul 2>nul
if not errorlevel 1 goto :start
echo Installation du pilote de navigateur...
call npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto :failed
:start
node robot.mjs
if errorlevel 1 goto :failed
exit /b 0
:node
echo Installe Node.js LTS depuis https://nodejs.org puis relance ce fichier.
:failed
pause
exit /b 1
