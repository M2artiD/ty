@echo off
setlocal
node "%~dp0cli.mjs" %*
exit /b %errorlevel%
