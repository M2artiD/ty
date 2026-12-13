@echo off
setlocal
title ty - Team Yield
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
if exist "%LOCALAPPDATA%\Microsoft\Windows Terminal\Fragments\HiveFlow\profile.json" if exist "%LOCALAPPDATA%\Microsoft\WindowsApps\wt.exe" (
  "%LOCALAPPDATA%\Microsoft\WindowsApps\wt.exe" -w new new-tab -p "{1527b90d-9ee1-5cb8-b946-a695550eb700}" -d "%CD%" --title "ty - Team Yield" node.exe "%~dp0cli.mjs" --interactive --mode single --provider codex --codex-https
  if not errorlevel 1 exit /b 0
)
node.exe "%~dp0cli.mjs" --interactive --mode single --provider codex --codex-https
if errorlevel 1 pause
