@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo [UC-053] Creating Python virtual environment...
    python -m venv .venv
)

echo [UC-053] Installing/verifying Python dependencies...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo [UC-053] Failed to install dependencies.
    pause
    exit /b 1
)

echo [UC-053] Starting FastAPI Quantum Optimization Server on http://127.0.0.1:8000 ...
".venv\Scripts\python.exe" -m uvicorn src.api.main:app --host 127.0.0.1 --port 8000 --reload
pause