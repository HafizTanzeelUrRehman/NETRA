@echo off
setlocal
set "PROJECT_ROOT=%~dp0.."
if exist "%PROJECT_ROOT%\.venv\Scripts\python.exe" (
  "%PROJECT_ROOT%\.venv\Scripts\python.exe" -m PyInstaller %*
  exit /b %errorlevel%
)
py -3 -m PyInstaller %*
if %errorlevel% equ 0 exit /b 0
python -m PyInstaller %*
exit /b %errorlevel%
