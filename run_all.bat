@echo off
setlocal
cd /d "%~dp0"
echo [UC-053] Launching Backend (port 8000) and Frontend (port 5173)...
start "UC-053 Backend" cmd /k "%~dp0run_backend.bat"
timeout /t 3 /nobreak >nul
start "UC-053 Frontend" cmd /k "%~dp0run_frontend.bat"
echo [UC-053] Open http://localhost:5173 in your browser.
