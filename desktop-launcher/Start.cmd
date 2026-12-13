@echo off
cd /d "%~dp0"
if not exist "%~dp0node.exe" (
  echo The app runtime is missing. Please restore node.exe in this folder.
  pause
  exit /b 1
)
"%~dp0node.exe" "%~dp0server.cjs"
if errorlevel 1 pause
