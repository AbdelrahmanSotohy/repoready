@echo off
rem Opens the RepoReady dashboard. The first start installs and builds it, which needs the internet.
title RepoReady
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo RepoReady needs Node.js 22.13 or newer. Get it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist "dist\web\index.html" (
  echo First start: installing and building RepoReady. This can take a few minutes.
  call npm.cmd ci || goto failed
  call npm.cmd run build || goto failed
)

echo Close this window when you are done. That stops RepoReady.
echo.
node "dist\cli\index.js" serve --open || goto failed
exit /b 0

:failed
echo.
echo RepoReady could not start. The lines above say why.
pause
exit /b 1
