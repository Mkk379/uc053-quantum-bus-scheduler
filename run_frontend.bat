@echo off
setlocal
cd /d "%~dp0\frontend"

if not exist "node_modules" (
    echo [UC-053] Installing frontend npm packages...
    call npm install
)

echo [UC-053] Starting Vite React Frontend on http://localhost:5173 ...
call npm run dev
