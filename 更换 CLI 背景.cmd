@echo off
setlocal
cd /d "%~dp0"
node.exe "%~dp0cli.mjs" --background
pause
