@echo off
rem Lance Chat IA et ouvre sa fenetre.
cd /d "%~dp0"
if exist "ChatIA.exe" goto exe
where node >nul 2>nul
if errorlevel 1 goto sans_node
start "Chat IA" /min cmd /c "node serveur.js || pause"
exit /b

:exe
start "Chat IA" /min "ChatIA.exe"
exit /b

:sans_node
echo Node.js 18 ou plus est necessaire. Installez-le depuis https://nodejs.org puis relancez.
pause
