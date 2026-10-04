@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install the LTS version from https://nodejs.org/
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo Rust is required to build Clipbridge. Install it from https://rustup.rs/
  echo End users do not need Rust; it is only needed on the build computer.
  pause
  exit /b 1
)

if "%TAURI_SIGNING_PRIVATE_KEY%"=="" (
  echo TAURI_SIGNING_PRIVATE_KEY must point to the private updater signing key.
  echo Keep this key private. It must never be committed to GitHub.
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
call npm run build:win
if errorlevel 1 goto :failed

echo [4/4] Build complete.
echo Installer folder: src-tauri\target\release\bundle\nsis
start "" "%~dp0src-tauri\target\release\bundle\nsis"
pause
exit /b 0

:failed
echo Build failed. Review the message above.
pause
exit /b 1
