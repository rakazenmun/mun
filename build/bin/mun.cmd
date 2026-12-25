@echo off
setlocal
set "app=%~dp0..\.."
if "%~1"=="" goto open
set ELECTRON_RUN_AS_NODE=1
"%app%\mun.exe" "%app%\resources\app.asar\bin\mun.js" %*
exit /b %errorlevel%
:open
start "" "%app%\mun.exe"
