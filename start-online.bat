@echo off
title Bounce Brawl online server
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py --online %*
) else (
  where py >nul 2>nul
  if %errorlevel%==0 (
    py server.py --online %*
  ) else (
    echo Python was not found. Install it from https://www.python.org/downloads/ and try again.
  )
)
pause
