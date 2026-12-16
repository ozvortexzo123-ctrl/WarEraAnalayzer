@echo off
title WarEra Analyzer
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js is required to run this website server.
  echo Download the LTS version from https://nodejs.org , install it, then double-click this file again.
  echo.
  pause
  exit /b 1
)
start "" "http://localhost:3000"
node server.js
pause
