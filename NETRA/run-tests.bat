@echo off
setlocal enabledelayedexpansion
title NETRA Pytest Test Suite

echo ========================================================
echo Running NETRA Automated Pytest Test Suite...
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

:: Locate Pytest executable
set "PYTEST_EXE="
if exist "%PROJECT_ROOT%NETRA\venv\Scripts\pytest.exe" (
    set "PYTEST_EXE=%PROJECT_ROOT%NETRA\venv\Scripts\pytest.exe"
) else if exist "%PROJECT_ROOT%venv\Scripts\pytest.exe" (
    set "PYTEST_EXE=%PROJECT_ROOT%venv\Scripts\pytest.exe"
) else (
    where pytest >nul 2>nul
    if !errorlevel! equ 0 (
        set "PYTEST_EXE=pytest"
    )
)

if "!PYTEST_EXE!"=="" (
    echo [ERROR] Pytest was not found in virtual environment!
    pause
    exit /b 1
)

echo [INFO] Running: !PYTEST_EXE! -v backend/tests/
"!PYTEST_EXE!" -v backend/tests/

pause
