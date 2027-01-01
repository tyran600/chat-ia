@echo off
rem Lance le chat en ligne de commande.
chcp 65001 >nul
title Chat IA
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto sans_node
node chat.js
if errorlevel 1 pause
exit /b

:sans_node
echo Node.js 18 ou plus est necessaire. Installez-le depuis https://nodejs.org puis relancez.
pause
