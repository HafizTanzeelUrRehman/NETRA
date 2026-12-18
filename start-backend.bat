@echo off
setlocal enabledelayedexpansion
title NETRA Backend Server (FastAPI)

echo ========================================================
echo Starting NETRA FastAPI Backend Server on port 8000...
echo ========================================================

:: Determine project root directory
set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

if exist "backend\main.py" (
    set "PROJECT_ROOT=%SCRIPT_DIR%"
) else if exist "..\backend\main.py" (
    cd /d "%SCRIPT_DIR%.."
    set "PROJECT_ROOT=%CD%\"
) else (
    set "PROJECT_ROOT=%SCRIPT_DIR%"
)

cd /d "%PROJECT_ROOT%"
set PYTHONPATH=%PROJECT_ROOT%

:: Locate Python executable
set "PYTHON_EXE="
if exist "%PROJECT_ROOT%NETRA\.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%PROJECT_ROOT%NETRA\.venv\Scripts\python.exe"
) else if exist "%PROJECT_ROOT%.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%PROJECT_ROOT%.venv\Scripts\python.exe"
) else if exist "%PROJECT_ROOT%NETRA\venv\Scripts\python.exe" (
    set "PYTHON_EXE=%PROJECT_ROOT%NETRA\venv\Scripts\python.exe"
) else if exist "%PROJECT_ROOT%venv\Scripts\python.exe" (
    set "PYTHON_EXE=%PROJECT_ROOT%venv\Scripts\python.exe"
) else (
    where python >nul 2>nul
    if !errorlevel! equ 0 (
        set "PYTHON_EXE=python"
    )
)

if "!PYTHON_EXE!"=="" (
    echo [ERROR] Python virtual environment was not found!
    echo Looked in:
    echo   - %PROJECT_ROOT%NETRA\.venv\Scripts\python.exe
    echo   - %PROJECT_ROOT%.venv\Scripts\python.exe
    echo   - %PROJECT_ROOT%NETRA\venv\Scripts\python.exe
    echo Please make sure Python and virtual environment are installed.
    pause
    exit /b 1
)

echo [INFO] Using Python: !PYTHON_EXE!
echo [INFO] Project Directory: %PROJECT_ROOT%

"!PYTHON_EXE!" -c "import sys, pktlib; assert sys.version_info >= (3, 10)"
if !errorlevel! neq 0 (
    echo [ERROR] Cisco .pkt support needs Python 3.10+ with pktlib installed.
    echo Install the backend requirements in a Python 3.10+ environment, then restart NETRA.
    pause
    exit /b 1
)

:: Check if port 8000 is already in use
netstat -ano | findstr /R /C:":8000 .*LISTENING" >nul 2>&1
if !errorlevel! equ 0 (
    echo [WARNING] Port 8000 is already in use!
    echo Attempting to terminate existing process on port 8000...
    for /f "tokens=5" %%a in ('netstat -ano ^| findstr /R /C:":8000 .*LISTENING"') do (
        echo Killing existing PID: %%a
        taskkill /F /PID %%a >nul 2>&1
    )
    ping -n 2 127.0.0.1 >nul 2>&1
)

echo [INFO] Launching Uvicorn on http://127.0.0.1:8000 ...
"!PYTHON_EXE!" -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload

if !errorlevel! neq 0 (
    echo.
    echo [ERROR] Backend server stopped or failed to start with code !errorlevel!.
    pause
)
