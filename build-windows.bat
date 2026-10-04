@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install the LTS version from https://nodejs.org/
  pause
  exit /b 1
)

echo [1/4] Installing dependencies...
call npm ci
if errorlevel 1 goto :failed

echo [2/4] Checking source...
call npm run check
if errorlevel 1 goto :failed

echo [3/4] Building Clipbridge for Windows x64...
call npm run dist:win
if errorlevel 1 goto :failed

echo [4/4] Build complete.
echo Installer: release\Clipbridge-Setup-0.1.0-x64.exe
start "" "%~dp0release"
pause
exit /b 0

:failed
echo Build failed. Review the message above.
pause
exit /b 1
