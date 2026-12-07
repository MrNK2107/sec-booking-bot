@echo off
rem Headless run used by the scheduled task. Output goes to logs\service.log.
cd /d "%~dp0.."
if not exist logs mkdir logs
set HEADLESS=true
if "%SERVICE_MAX_RUNTIME_MINUTES%"=="" set SERVICE_MAX_RUNTIME_MINUTES=600
set MAX_RUNTIME_MINUTES=%SERVICE_MAX_RUNTIME_MINUTES%
node src\index.js >> logs\service.log 2>&1
