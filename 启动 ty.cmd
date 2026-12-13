@echo off
setlocal
title ty - Team Yield
cd /d "%~dp0"
where.exe node >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 22.13 or later.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo Missing web files. Run npm ci and npm run build.
  pause
  exit /b 1
)
if "%~1"=="" (
  node server\index.mjs --open
) else (
  node server\index.mjs --open "%~f1"
)
if errorlevel 1 pause
