@echo off
cd /d "%~dp0"
set "NODE=%LOCALAPPDATA%\Programs\bots-windows\resources\runtime\node.exe"
if not exist "%NODE%" set "NODE=%LOCALAPPDATA%\Programs\Bots\resources\runtime\node.exe"
if not exist "%NODE%" (
 echo Instale o Bots no perfil atual e feche o aplicativo antes de recuperar.
 pause
 exit /b 1
)
"%NODE%" Assistente.mjs
