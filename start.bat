@echo off
cd /d "%~dp0"
start "NagarSetu server" cmd /k "node server.js"
timeout /t 2 /nobreak >nul
start "" http://localhost:3001/register.html
