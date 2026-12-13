@echo off
setlocal
title ty - Team Yield GUI
if "%~1"=="" (
  cd /d "%~dp0" || exit /b 1
) else (
  cd /d "%~f1" || exit /b 1
)
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.13 or later is required.
  pause
  exit /b 1
)
if not exist "%~dp0dist\gui.html" (
  echo Missing GUI. Run npm ci and npm run build.
  pause
  exit /b 1
)
node.exe "%~dp0cli.mjs" --desktop
if errorlevel 1 pause
