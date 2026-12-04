@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\start-rms-server.ps1"
start "" "http://127.0.0.1:4000/"

