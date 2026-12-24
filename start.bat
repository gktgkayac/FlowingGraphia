@echo off
setlocal
cd /d "%~dp0" || goto setup
if not exist ".venv\Scripts\python.exe" goto setup
if not exist "frontend\node_modules\.bin\vite.cmd" goto setup
.venv\Scripts\python.exe -c "import backend.main, backend.reporting, cv2.ximgproc" || goto setup
.venv\Scripts\python.exe -c "import socket; sockets=[socket.socket(),socket.socket()]; [s.bind(('127.0.0.1',p)) for s,p in zip(sockets,[8000,5173])]" || goto ports
start "Flowing Graphia API" cmd /k ".venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000"
cd frontend
echo Opening Flowing Graphia at http://127.0.0.1:5173
call npm.cmd run dev -- --open
if errorlevel 1 goto frontend
exit /b 0
:ports
echo Cannot bind localhost ports 8000 and 5173. Close previous instances first.
goto failed
:frontend
echo Frontend startup failed. Check Node.js and close the API window before restarting.
goto failed
:setup
echo Dependencies unavailable. Follow the installation instructions in README.md.
:failed
pause
exit /b 1
