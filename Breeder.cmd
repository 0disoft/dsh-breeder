@echo off
cd /d "%~dp0"
bun scripts/manager.ts %*
if errorlevel 1 pause
