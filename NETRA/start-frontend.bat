@echo off
setlocal enabledelayedexpansion
title NETRA Frontend Dashboard (Vite React)

echo ========================================================
echo Starting NETRA React Dashboard with Vite on port 5173...
echo ========================================================

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

if exist "frontend\package.json" (
    cd /d "%SCRIPT_DIR%frontend"
) else if exist "..\frontend\package.json" (
    cd /d "%SCRIPT_DIR%..\frontend"
) else (
    echo [ERROR] Frontend directory not found!
    pause
    exit /b 1
)

echo [INFO] Running in: %CD%
cmd /c "npm.cmd run dev"

if !errorlevel! neq 0 (
    echo.
    echo [ERROR] Frontend server stopped with code !errorlevel!.
    pause
)
