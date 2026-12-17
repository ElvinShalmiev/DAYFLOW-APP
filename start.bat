@echo off
cd /d "%~dp0" || exit /b 1
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -B app.py
) else (
    where py >nul 2>nul
    if errorlevel 1 (python -B app.py) else (py -3 -B app.py)
)
pause
